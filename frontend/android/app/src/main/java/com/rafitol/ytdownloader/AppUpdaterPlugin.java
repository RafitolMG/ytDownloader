package com.rafitol.ytdownloader;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Downloads a new APK of the app into its cache and installs it with
 * PackageInstaller. The release check itself is in JS (features/appUpdate).
 *
 * Downloads and installs run one at a time on their own thread, so a second
 * download() of the same version finds the first one's file and reuses it.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String ACTION_INSTALL_RESULT = "com.rafitol.ytdownloader.INSTALL_RESULT";
    private static final Pattern VERSION = Pattern.compile("\\d{1,5}\\.\\d{1,2}\\.\\d{1,2}");
    private static final long PROGRESS_EVERY_MS = 250;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private BroadcastReceiver installResults;

    @Override
    public void load() {
        installResults = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                onInstallResult(intent);
            }
        };
        ContextCompat.registerReceiver(getContext().getApplicationContext(), installResults,
                new IntentFilter(ACTION_INSTALL_RESULT), ContextCompat.RECEIVER_NOT_EXPORTED);
        worker.execute(this::dropInstalled);
    }

    @Override
    protected void handleOnDestroy() {
        getContext().getApplicationContext().unregisterReceiver(installResults);
        worker.shutdownNow();
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String version = call.getString("version", "");
        String sha256 = call.getString("sha256");
        long size = call.getData().optLong("size", -1);
        if (!VERSION.matcher(version).matches()) {
            call.reject("version has to be X.Y.Z");
            return;
        }
        String scheme = Uri.parse(url).getScheme();
        // http only so a debug build can be tested against a server on the host.
        if (!"https".equals(scheme) && !("http".equals(scheme) && debuggable())) {
            call.reject("only https downloads");
            return;
        }
        worker.execute(() -> {
            try {
                fetch(url, version, sha256 == null ? null : sha256.toLowerCase(Locale.ROOT), size);
                call.resolve();
            } catch (Exception e) {
                call.reject("download failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void install(PluginCall call) {
        String version = call.getString("version", "");
        if (!VERSION.matcher(version).matches()) {
            call.reject("version has to be X.Y.Z");
            return;
        }
        File apk = apkFor(version);
        if (!apk.isFile()) {
            call.reject("nothing downloaded for " + version);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            try {
                launch(settings);
            } catch (ActivityNotFoundException e) {
                call.reject("could not open the install permission screen", e);
                return;
            }
            call.resolve(status("needs-permission"));
            return;
        }
        worker.execute(() -> {
            try {
                commit(apk);
                call.resolve(status("started"));
            } catch (Exception e) {
                call.reject("could not start the install: " + e.getMessage(), e);
            }
        });
    }

    private void fetch(String url, String version, String sha256, long size)
            throws IOException, NoSuchAlgorithmException {
        File apk = apkFor(version);
        File[] old = updatesDir().listFiles();
        if (old != null) {
            for (File f : old) {
                if (!f.equals(apk)) f.delete();
            }
        }
        if (apk.isFile() && (sha256 != null ? sha256.equals(sha256Of(apk)) : size < 0 || apk.length() == size)) {
            progress(apk.length(), apk.length());
            return;
        }

        File part = new File(apk.getPath() + ".part");
        // HttpURLConnection follows GitHub's redirect to its file host but never
        // from https to http.
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(30_000);
        try {
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("HTTP " + code);
            }
            long total = conn.getContentLengthLong();
            if (total < 0) total = Math.max(size, 0);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long received = 0;
            long lastEvent = 0;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (Thread.currentThread().isInterrupted()) {
                        throw new InterruptedIOException("cancelled");
                    }
                    out.write(buf, 0, n);
                    digest.update(buf, 0, n);
                    received += n;
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastEvent >= PROGRESS_EVERY_MS) {
                        lastEvent = now;
                        progress(received, total);
                    }
                }
                out.getFD().sync();
            }
            progress(received, Math.max(total, received));
            if (size >= 0 && received != size) {
                throw new IOException("got " + received + " bytes, expected " + size);
            }
            if (sha256 != null && !sha256.equals(hex(digest.digest()))) {
                throw new IOException("sha256 mismatch");
            }
            apk.delete();
            if (!part.renameTo(apk)) {
                throw new IOException("could not save the APK");
            }
        } finally {
            conn.disconnect();
            part.delete();
        }
    }

    private void commit(File apk) throws IOException {
        Context context = getContext();
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        // A session from an earlier try (left waiting for a confirmation that
        // never came) would show its own prompt on top of this one.
        for (PackageInstaller.SessionInfo s : installer.getMySessions()) {
            try {
                installer.abandonSession(s.getSessionId());
            } catch (RuntimeException ignored) {
            }
        }

        PackageInstaller.SessionParams params =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android skips the prompt only when it can (see the manifest);
            // otherwise STATUS_PENDING_USER_ACTION comes back as usual.
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                session.fsync(out);
            }
            // Mutable: the installer fills in the status extras.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            Intent result = new Intent(ACTION_INSTALL_RESULT).setPackage(context.getPackageName());
            PendingIntent pending = PendingIntent.getBroadcast(context, id, result, flags);
            session.commit(pending.getIntentSender());
        } catch (IOException | RuntimeException e) {
            installer.abandonSession(id);
            throw e;
        }
    }

    private void onInstallResult(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent.class);
            try {
                if (confirm == null) throw new ActivityNotFoundException("no confirmation screen");
                launch(confirm);
                return;
            } catch (ActivityNotFoundException e) {
                status = PackageInstaller.STATUS_FAILURE;
                message = e.getMessage();
            }
        }
        // Success replaces this process before anyone could hear about it.
        if (status == PackageInstaller.STATUS_SUCCESS) return;
        JSObject data = new JSObject();
        data.put("status", status == PackageInstaller.STATUS_FAILURE_ABORTED ? "aborted" : "failed");
        if (message != null) data.put("message", message);
        notifyListeners("installResult", data, true);
    }

    /** The APK of the version that's running, or of an older one, is no use any more. */
    private void dropInstalled() {
        File[] files = updatesDir().listFiles();
        if (files == null) return;
        long installed;
        try {
            installed = PackageInfoCompat.getLongVersionCode(
                    getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0));
        } catch (PackageManager.NameNotFoundException e) {
            return;
        }
        for (File f : files) {
            String name = f.getName();
            String version = name.startsWith("YTDL-") && name.endsWith(".apk")
                    ? name.substring(5, name.length() - 4) : "";
            if (!VERSION.matcher(version).matches() || buildOf(version) <= installed) f.delete();
        }
    }

    private void launch(Intent intent) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.startActivity(intent);
        } else {
            getContext().startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }

    private void progress(long received, long total) {
        JSObject data = new JSObject();
        data.put("received", received);
        data.put("total", total);
        notifyListeners("progress", data);
    }

    private File updatesDir() {
        File dir = new File(getContext().getCacheDir(), "updates");
        dir.mkdirs();
        return dir;
    }

    private File apkFor(String version) {
        return new File(updatesDir(), "YTDL-" + version + ".apk");
    }

    private boolean debuggable() {
        return (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private static JSObject status(String status) {
        JSObject out = new JSObject();
        out.put("status", status);
        return out;
    }

    private static long buildOf(String version) {
        String[] p = version.split("\\.");
        return Long.parseLong(p[0]) * 10000 + Long.parseLong(p[1]) * 100 + Long.parseLong(p[2]);
    }

    private static String sha256Of(File file) throws IOException, NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                digest.update(buf, 0, n);
            }
        }
        return hex(digest.digest());
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            out.append(String.format("%02x", b));
        }
        return out.toString();
    }
}
