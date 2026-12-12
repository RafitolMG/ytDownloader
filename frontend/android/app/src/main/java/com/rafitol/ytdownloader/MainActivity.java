package com.rafitol.ytdownloader;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.rafitol.ytdownloader.media.MediaSessionPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Must be registered before the bridge starts.
        registerPlugin(FileSaverPlugin.class);
        registerPlugin(MediaSessionPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        // Started by Android Auto so the WebView can play: stay out of sight.
        if (savedInstanceState == null
                && getIntent().getBooleanExtra(MediaSessionPlugin.EXTRA_BACKGROUND, false)) {
            moveTaskToBack(true);
        }
    }
}
