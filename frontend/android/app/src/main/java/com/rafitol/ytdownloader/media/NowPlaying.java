package com.rafitol.ytdownloader.media;

import android.graphics.Bitmap;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import java.util.Collections;
import java.util.List;

/**
 * What the WebView player last reported. Process-wide so that PlaybackService
 * picks it up whenever it starts, whether the player or Android Auto started it.
 * Only touched on the main thread.
 */
final class NowPlaying {
    static String title = "";
    static String artist = "";
    static String album = "";
    static Bitmap artwork;
    static long durationMs;
    static long positionMs;
    static float speed = 1f;
    static int state = PlaybackStateCompat.STATE_NONE;
    static List<MediaSessionCompat.QueueItem> queue = Collections.emptyList();
    static long activeQueueId = MediaSessionCompat.QueueItem.UNKNOWN_ID;

    static boolean isActive() {
        return state == PlaybackStateCompat.STATE_PLAYING || state == PlaybackStateCompat.STATE_PAUSED;
    }

    private NowPlaying() {}
}
