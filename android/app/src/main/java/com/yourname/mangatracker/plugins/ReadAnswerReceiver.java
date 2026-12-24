// Receives one of the immutable Yes/No intents created by SavedNotifications.
package com.yourname.mangatracker.plugins;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReadAnswerReceiver extends BroadcastReceiver {
    /** Records a matching prompt's first answer for the active account. */
    @Override public void onReceive(Context context, Intent intent) {
        if (!SavedNotifications.ANSWER_ACTION.equals(intent.getAction())) return;
        try {
            SavedNotifications.answer(context, intent.getStringExtra("id"), intent.getStringExtra("token"),
                intent.getStringExtra("answer"));
        } catch (Exception ignored) {
            // Keep the notice in place when the answer could not be saved.
        }
    }
}
