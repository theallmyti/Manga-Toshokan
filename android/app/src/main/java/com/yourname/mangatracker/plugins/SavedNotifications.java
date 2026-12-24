// Stores the public saved-library count and account-scoped notifications for Android.
package com.yourname.mangatracker.plugins;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import com.yourname.mangatracker.MainActivity;
import com.yourname.mangatracker.R;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class SavedNotifications {
    static final String ANSWER_ACTION = "com.yourname.mangatracker.READ_ANSWER";
    private static final String CHANNEL = "library";
    private static final String SUMMARY = "saved-summary";
    private static final String GENERAL = "general";
    private static final long PROMPT_LIFETIME = 24 * 3_600_000L;
    private static final int NOTICE_ID = 1;
    private static final int MAX_PROMPTS = 32;
    private static final String GROUP = "chapters";
    private static final int ICON_TIMEOUT_MS = 3000;
    private static final int ICON_MAX_BYTES = 2_000_000;
    private static final int ICON_SIZE = 256;

    /** Returns the current system notification permission, including the global off setting. */
    static boolean allowed(Context context) {
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    /** Adds or replaces the public saved copy. Signing out or changing account clears old notices. */
    static synchronized boolean update(Context context, JSONObject input, boolean enabled) throws JSONException, IOException {
        JSONObject state = read(context);
        String account = input.optString("account", "");
        if (enabled && (account.isEmpty() || account.length() > 256)) throw new IOException("Invalid account");
        if (!enabled && !account.isEmpty() && !account.equals(state.optString("account"))) return false;
        boolean reset = !enabled || !account.equals(state.optString("account"));
        JSONObject replacement = reset ? new JSONObject() : state;
        if (enabled) {
            replacement.put("account", account);
            replacement.put("quietMinutes", input.optString("quietMinutes", ""));
            replacement.put("summaryIntervalMs", Math.max(1, input.optLong("summaryIntervalMs", Long.MAX_VALUE)));
            replacement.put("waiting", Math.max(0, input.optInt("waiting")));
            replacement.put("publicIds", input.optJSONArray("publicIds"));
            removeUnavailablePrompts(context, replacement);
        }
        write(context, replacement);
        if (reset) manager(context).cancelAll();
        if (!enabled || waiting(replacement) == 0) manager(context).cancel(SUMMARY, NOTICE_ID);
        return true;
    }

    /** Shows plain foreground feedback when OS permission and the active quiet window allow it. */
    static synchronized boolean show(Context context, String title, String body) throws JSONException {
        JSONObject state = read(context);
        if (!allowed(context) || quiet(state, Calendar.getInstance())) return false;
        post(context, GENERAL, notice(context, title, body).build());
        return true;
    }

    /** Queues one unique prompt for a saved account and checks whether it may be shown now. */
    static synchronized boolean prompt(Context context, JSONObject input) throws JSONException, IOException {
        JSONObject state = read(context);
        String account = input.optString("account", "");
        String id = input.optString("id", "");
        String entryId = input.optString("entryId", "");
        if (account.isEmpty() || !account.equals(state.optString("account")) || id.isEmpty() || id.length() > 256) return false;
        if (!entryId.isEmpty() && !publicIds(state).contains(entryId)) return false;
        JSONObject prompts = prompts(state);
        expire(context, prompts, System.currentTimeMillis());
        if (prompts.has(id)) return true;
        if (prompts.length() >= MAX_PROMPTS) return false;
        JSONObject prompt = new JSONObject()
            .put("token", UUID.randomUUID().toString())
            .put("entryId", entryId)
            .put("title", entryId.isEmpty() ? "Reading check-in" : truncate(input.optString("title"), 160))
            .put("body", entryId.isEmpty() ? "Did you finish reading?" : truncate(input.optString("body"), 300))
            .put("createdAt", System.currentTimeMillis());
        String cover = input.optString("cover", "");
        if (!entryId.isEmpty() && cover.startsWith("https://") && cover.length() <= 500) prompt.put("cover", cover);
        prompts.put(id, prompt);
        state.put("prompts", prompts);
        if (input.has("quietMinutes")) state.put("quietMinutes", input.optString("quietMinutes", ""));
        write(context, state);
        check(context);
        return true;
    }

    /** Records only the first answer to the exact live prompt token and removes the system notice. */
    static synchronized void answer(Context context, String id, String token, String answer) throws JSONException, IOException {
        if (id == null || token == null || (!"yes".equals(answer) && !"no".equals(answer))) return;
        JSONObject state = read(context);
        JSONObject prompt = prompts(state).optJSONObject(id);
        if (prompt == null || !token.equals(prompt.optString("token")) || prompt.has("answer")
            || expired(prompt, System.currentTimeMillis())) return;
        prompt.put("answer", answer);
        prompt.remove("title");
        prompt.remove("body");
        write(context, state);
        manager(context).cancel(promptTag(id), NOTICE_ID);
    }

    /** Returns and consumes answers for the supplied active account. No other account can read them. */
    static synchronized JSONArray take(Context context, String account) throws JSONException, IOException {
        JSONArray result = new JSONArray();
        JSONObject state = read(context);
        if (account.isEmpty() || !account.equals(state.optString("account"))) return result;
        JSONObject prompts = prompts(state);
        boolean changed = expire(context, prompts, System.currentTimeMillis());
        Iterator<String> ids = prompts.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject prompt = prompts.getJSONObject(id);
            if (!prompt.has("answer")) continue;
            result.put(new JSONObject().put("id", id).put("answer", prompt.getString("answer")));
            ids.remove();
        }
        if (changed || result.length() != 0) write(context, state);
        return result;
    }

    /** Refreshes eligible prompts and posts at most one summary per five hours, even across process restarts. */
    static synchronized int check(Context context) throws JSONException, IOException {
        JSONObject state = read(context);
        if (state.optString("account").isEmpty()) return 0;
        int waiting = waiting(state);
        Calendar clock = Calendar.getInstance();
        long now = clock.getTimeInMillis();
        JSONObject prompts = prompts(state);
        boolean changed = expire(context, prompts, now);
        state.put("lastCheck", now);
        changed = true;
        if (allowed(context) && !quiet(state, clock)) {
            Iterator<String> ids = prompts.keys();
            while (ids.hasNext()) {
                String id = ids.next();
                JSONObject prompt = prompts.getJSONObject(id);
                if (prompt.optBoolean("posted") || prompt.has("answer")) continue;
                postPrompt(context, id, prompt);
                prompt.put("posted", true);
                changed = true;
            }
            long last = state.optLong("lastSummary", 0);
            long interval = state.optLong("summaryIntervalMs", Long.MAX_VALUE);
            if (waiting > 0 && (last == 0 || last > now || now - last >= interval)) {
                String body = waiting == 1 ? "1 series has unread chapters." : waiting + " series have unread chapters.";
                post(context, SUMMARY, notice(context, "Chapter updates", body).setGroup(GROUP).setGroupSummary(true).build());
                state.put("lastSummary", now);
                changed = true;
            }
        }
        if (changed) write(context, state);
        return waiting;
    }

    /** Time (milliseconds) of the last background check that ran for the signed-in account, or 0 when none has. */
    static synchronized long lastCheck(Context context) {
        try {
            return Math.max(0, read(context).optLong("lastCheck", 0));
        } catch (JSONException error) {
            return 0;
        }
    }

    /** Builds a private lock-screen notification with Yes and No for the same prompt token. */
    private static void postPrompt(Context context, String id, JSONObject prompt) throws JSONException {
        post(context, promptTag(id), promptNotice(context, id, prompt, null).build());
        String cover = prompt.optString("cover", "");
        if (!cover.isEmpty()) loadCover(context.getApplicationContext(), id, prompt.getString("token"), cover);
    }

    /** Builds the prompt notice: Yes, No and Open buttons, grouped with the summary, with the cover as large icon when given. */
    private static Notification.Builder promptNotice(Context context, String id, JSONObject prompt, Bitmap icon) throws JSONException {
        String token = prompt.getString("token");
        Notification.Builder builder = notice(context, prompt.getString("title"), prompt.getString("body"));
        builder.setGroup(GROUP).setOnlyAlertOnce(true);
        if (icon != null) builder.setLargeIcon(icon);
        builder.addAction(new Notification.Action.Builder(null, "Yes", action(context, id, token, "yes")).build());
        builder.addAction(new Notification.Action.Builder(null, "No", action(context, id, token, "no")).build());
        String entryId = prompt.optString("entryId", "");
        if (!entryId.isEmpty()) builder.addAction(new Notification.Action.Builder(null, "Open", openAction(context, entryId, token)).build());
        return builder;
    }

    /** Makes an immutable intent that opens the app on one series; MainActivity hands the ID to the page. */
    private static PendingIntent openAction(Context context, String entryId, String token) {
        Intent intent = new Intent(context, MainActivity.class).setAction(NotificationOpen.ACTION)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.setData(Uri.parse("manga-read://open/" + token));
        intent.putExtra(NotificationOpen.EXTRA, entryId);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    /** Downloads the cover on a short-lived thread, so the notice is never held up, then adds it as the large icon. Failures are silent. */
    private static void loadCover(Context app, String id, String token, String cover) {
        Thread worker = new Thread(() -> {
            Bitmap icon = fetchIcon(cover);
            if (icon == null) return;
            try {
                attachIcon(app, id, token, icon);
            } catch (Exception ignored) {
                // The notice stays as it is, without a picture.
            }
        }, "cover-icon");
        worker.setDaemon(true);
        worker.start();
    }

    /** Re-posts a prompt with its cover only while it is still on screen, unanswered and unexpired. */
    private static synchronized void attachIcon(Context context, String id, String token, Bitmap icon) throws JSONException {
        JSONObject prompt = prompts(read(context)).optJSONObject(id);
        if (prompt == null || !token.equals(prompt.optString("token")) || prompt.has("answer") || expired(prompt, System.currentTimeMillis())) return;
        if (Build.VERSION.SDK_INT < 23) return;
        boolean showing = false;
        for (android.service.notification.StatusBarNotification active : manager(context).getActiveNotifications()) {
            if (promptTag(id).equals(active.getTag())) showing = true;
        }
        if (showing) post(context, promptTag(id), promptNotice(context, id, prompt, icon).build());
    }

    /** Loads a small https picture with a 3 second limit and a 2 MB cap. Returns null on any problem. */
    private static Bitmap fetchIcon(String address) {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(address);
            if (!"https".equals(url.getProtocol())) return null;
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(ICON_TIMEOUT_MS);
            connection.setReadTimeout(ICON_TIMEOUT_MS);
            if (connection.getResponseCode() != 200) return null;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            try (InputStream in = connection.getInputStream()) {
                int n;
                while ((n = in.read(buffer)) > 0) {
                    bytes.write(buffer, 0, n);
                    if (bytes.size() > ICON_MAX_BYTES) return null;
                }
            }
            byte[] data = bytes.toByteArray();
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
            int sample = 1;
            while (bounds.outWidth / (sample * 2) >= ICON_SIZE && bounds.outHeight / (sample * 2) >= ICON_SIZE) sample *= 2;
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = sample;
            return BitmapFactory.decodeByteArray(data, 0, data.length, options);
        } catch (Exception error) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Makes an immutable, uniquely addressed explicit broadcast for a single prompt response. */
    private static PendingIntent action(Context context, String id, String token, String answer) {
        Intent intent = new Intent(context, ReadAnswerReceiver.class).setAction(ANSWER_ACTION);
        intent.setData(Uri.parse("manga-read://answer/" + token + "/" + answer));
        intent.putExtra("id", id).putExtra("token", token).putExtra("answer", answer);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    /** Creates the notification channel on supported Android versions and configures one notice. */
    private static Notification.Builder notice(Context context, String title, String body) {
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            manager(context).createNotificationChannel(new NotificationChannel(CHANNEL, "Library updates", NotificationManager.IMPORTANCE_DEFAULT));
            builder = new Notification.Builder(context, CHANNEL);
        } else {
            builder = new Notification.Builder(context);
        }
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent launch = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE);
        return builder.setSmallIcon(R.drawable.ic_library_notification).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(launch)
            .setContentTitle(title.isEmpty() ? "Manga Toshokan" : title).setContentText(body).setAutoCancel(true);
    }

    /** Posts using the supplied stable tag so repeated checks replace the same notice. */
    private static void post(Context context, String tag, Notification notice) {
        manager(context).notify(tag, NOTICE_ID, notice);
    }

    /** Looks up the current local minute in the quiet-hours table computed by app/core/quiet.js. */
    private static boolean quiet(JSONObject state, Calendar clock) {
        String day = state.optString("quietMinutes");
        int minute = clock.get(Calendar.HOUR_OF_DAY) * 60 + clock.get(Calendar.MINUTE);
        return day.length() == 1440 && day.charAt(minute) == '1';
    }

    /** Removes expired prompts and their displayed notifications. */
    private static boolean expire(Context context, JSONObject prompts, long now) {
        boolean changed = false;
        Iterator<String> ids = prompts.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            if (!expired(prompts.optJSONObject(id), now)) continue;
            manager(context).cancel(promptTag(id), NOTICE_ID);
            ids.remove();
            changed = true;
        }
        return changed;
    }

    /** Revokes a typed prompt as soon as its series leaves the saved public library. */
    private static void removeUnavailablePrompts(Context context, JSONObject state) {
        JSONObject prompts = prompts(state);
        if (prompts.length() == 0) return;
        Set<String> available = publicIds(state);
        Iterator<String> ids = prompts.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject prompt = prompts.optJSONObject(id);
            String entryId = prompt == null ? "" : prompt.optString("entryId", "");
            if (entryId.isEmpty() || available.contains(entryId)) continue;
            manager(context).cancel(promptTag(id), NOTICE_ID);
            ids.remove();
        }
    }

    /** Reads the IDs supplied by the public snapshot, omitting missing or malformed values. */
    private static Set<String> publicIds(JSONObject state) {
        Set<String> ids = new HashSet<>();
        JSONArray entries = state.optJSONArray("publicIds");
        if (entries == null) return ids;
        for (int i = 0; i < entries.length(); i++) {
            Object entry = entries.opt(i);
            if (entry instanceof String) ids.add((String) entry);
        }
        return ids;
    }

    /** Treats malformed timestamps and prompts older than a day as expired. */
    private static boolean expired(JSONObject prompt, long now) {
        long created = prompt == null ? 0 : prompt.optLong("createdAt");
        return created <= 0 || now - created >= PROMPT_LIFETIME;
    }

    /** Reads a previously committed snapshot; invalid data fails instead of exposing another account. */
    private static JSONObject read(Context context) throws JSONException {
        return new JSONObject(prefs(context).getString("snapshot", "{}"));
    }

    /** Stores the complete small snapshot in one commit and reports storage failure. */
    private static void write(Context context, JSONObject state) throws IOException {
        SharedPreferences storage = prefs(context);
        String next = state.toString();
        if (next.equals(storage.getString("snapshot", "{}"))) return;
        if (!storage.edit().putString("snapshot", next).commit()) throw new IOException("Could not save snapshot");
    }

    /** Opens app-private preferences for the saved notification copy. */
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("saved-library-notifications", Context.MODE_PRIVATE);
    }

    /** Returns the current draft prompts or an empty map on the first run. */
    private static JSONObject prompts(JSONObject state) {
        JSONObject prompts = state.optJSONObject("prompts");
        return prompts == null ? new JSONObject() : prompts;
    }

    /** Returns the count of public series with unread chapters in the saved copy. */
    private static int waiting(JSONObject state) {
        return Math.max(0, state.optInt("waiting"));
    }

    /** Prefixes reading prompt tags so they cannot collide with general or summary notices. */
    private static String promptTag(String id) {
        return "prompt:" + id;
    }

    /** Bounds the text stored in preferences and passed to Android. */
    private static String truncate(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max);
    }

    /** Returns the OS service used to post and cancel application notifications. */
    private static NotificationManager manager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }
}
