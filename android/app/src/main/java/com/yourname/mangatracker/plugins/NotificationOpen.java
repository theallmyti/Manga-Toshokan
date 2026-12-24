// Remembers which series a notification's Open button asked for, until the page takes it. Used by MainActivity and MangaNotifications.
package com.yourname.mangatracker.plugins;

import android.content.Context;
import android.content.Intent;

public final class NotificationOpen {
    static final String ACTION = "com.yourname.mangatracker.OPEN_SERIES";
    static final String EXTRA = "openEntry";

    private NotificationOpen() {}

    /** Saves the series ID carried by an Open button intent; any other intent is ignored. */
    public static void remember(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        String id = intent.getStringExtra(EXTRA);
        if (id == null || id.isEmpty() || id.length() > 256) return;
        context.getSharedPreferences("saved-library-open", Context.MODE_PRIVATE).edit().putString("entry", id).apply();
        intent.setAction(Intent.ACTION_MAIN);
    }

    /** Returns the saved series ID once and forgets it. Empty text when there is none. */
    static String take(Context context) {
        android.content.SharedPreferences prefs = context.getSharedPreferences("saved-library-open", Context.MODE_PRIVATE);
        String id = prefs.getString("entry", "");
        if (!id.isEmpty()) prefs.edit().remove("entry").apply();
        return id;
    }
}
