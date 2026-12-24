// Capacitor access to notification permissions, reading prompts and the saved-library check.
package com.yourname.mangatracker.plugins;

import android.Manifest;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.os.Build;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "MangaNotifications", permissions = {
    @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
})
public class MangaNotifications extends Plugin {
    private static final int JOB_ID = 41501;

    /** Requests Android 13+ notification access, or checks whether pre-13 notifications are enabled. */
    @PluginMethod
    public void request(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "permissionResult");
        } else {
            permissionResult(call);
        }
    }

    /** Returns the effective OS notification setting after a permission decision. */
    @PermissionCallback
    private void permissionResult(PluginCall call) {
        call.resolve(new JSObject().put("status", SavedNotifications.allowed(getContext()) ? "granted" : "denied"));
    }

    /** Posts a generic foreground notice when permission and quiet hours allow it. */
    @PluginMethod
    public void show(PluginCall call) {
        try {
            call.resolve(new JSObject().put("ok", SavedNotifications.show(getContext(), call.getString("title", ""), call.getString("body", ""))));
        } catch (Exception error) {
            call.reject("Could not show the notification.");
        }
    }

    /** Returns the series ID the last Open button asked for (once), or an empty text. */
    @PluginMethod
    public void takeOpen(PluginCall call) {
        call.resolve(new JSObject().put("entryId", NotificationOpen.take(getContext())));
    }

    /** Saves a prompt for the active account, posting immediately when possible. */
    @PluginMethod
    public void prompt(PluginCall call) {
        try {
            call.resolve(new JSObject().put("ok", SavedNotifications.prompt(getContext(), call.getData())));
        } catch (Exception error) {
            call.reject("Could not save the reading prompt.");
        }
    }

    /** Consumes the current account's recorded notification answers. */
    @PluginMethod
    public void takeAnswers(PluginCall call) {
        try {
            call.resolve(new JSObject().put("answers", SavedNotifications.take(getContext(), call.getString("account", ""))));
        } catch (Exception error) {
            call.reject("Could not read notification answers.");
        }
    }

    /** Updates the saved public count and quiet hours, scheduling an offline periodic check. */
    @PluginMethod
    public void update(PluginCall call) {
        try {
            JobScheduler scheduler = getContext().getSystemService(JobScheduler.class);
            boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled"));
            if (!SavedNotifications.update(getContext(), call.getData(), enabled)) {
                call.resolve(new JSObject().put("ok", false));
                return;
            }
            if (!enabled) {
                scheduler.cancel(JOB_ID);
            } else {
                int hours = Math.max(1, Math.min(24, call.getInt("intervalHours", 3)));
                JobInfo current = scheduledCheck(scheduler);
                long interval = hours * 3_600_000L;
                if (current == null || current.getIntervalMillis() != interval) {
                    JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(getContext(), SavedLibraryJob.class))
                        .setPeriodic(interval)
                        .build();
                    if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) {
                        call.reject("Could not schedule the saved-library check.");
                        return;
                    }
                }
                SavedNotifications.check(getContext());
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("Could not update the saved-library check.");
        }
    }

    /** Finds our periodic job using the API available on this phone. */
    private JobInfo scheduledCheck(JobScheduler scheduler) {
        if (Build.VERSION.SDK_INT >= 24) return scheduler.getPendingJob(JOB_ID);
        for (JobInfo job : scheduler.getAllPendingJobs()) {
            if (job.getId() == JOB_ID) return job;
        }
        return null;
    }

    /** Runs the same saved-reader check immediately without making network requests. */
    @PluginMethod
    public void check(PluginCall call) {
        try {
            call.resolve(new JSObject().put("ok", true).put("waiting", SavedNotifications.check(getContext())));
        } catch (Exception error) {
            call.reject("Could not check the saved library.");
        }
    }

    /**
     * Reports what decides whether alerts can arrive: notification permission, battery optimisation and the last check time.
     * "batteryOptimized" is true when Android may stop the app in the background, false when exempt, and absent when unknown.
     */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject().put("allowed", SavedNotifications.allowed(getContext()));
        try {
            PowerManager power = getContext().getSystemService(PowerManager.class);
            if (power != null && Build.VERSION.SDK_INT >= 23) {
                result.put("batteryOptimized", !power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
            }
        } catch (Exception ignored) {
            // Unknown stays unknown rather than guessing.
        }
        result.put("lastCheck", SavedNotifications.lastCheck(getContext()));
        call.resolve(result);
    }

    /** Opens the Android battery optimisation list, or this app's details page when the phone has no such list. */
    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent list = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (Build.VERSION.SDK_INT >= 23 && list.resolveActivity(getContext().getPackageManager()) != null) {
                getContext().startActivity(list);
            } else {
                Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(details);
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("Could not open Android settings.");
        }
    }
}
