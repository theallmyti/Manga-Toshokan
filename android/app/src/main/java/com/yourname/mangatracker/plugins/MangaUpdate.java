// Installs a newer release of this app: download, check, hand to Android's installer.
// Android makes the final check that the update is signed with the same key as the installed app.
package com.yourname.mangatracker.plugins;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "MangaUpdate")
public class MangaUpdate extends Plugin {
    /** Says whether Android lets this app install updates yet. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("canInstall", getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(result);
    }

    /** Opens Android's one switch for this app: Install unknown apps. */
    @PluginMethod
    public void allow(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(intent);
        call.resolve();
    }

    /** Downloads, checks and installs the update. Input: url, sha256. Resolves { started } or rejects with a short reason. */
    @PluginMethod
    public void install(PluginCall call) {
        final String url = call.getString("url", "");
        final String sha = call.getString("sha256", "");
        if (!getContext().getPackageManager().canRequestPackageInstalls()) {
            call.reject("Allow installs for this app first.");
            return;
        }
        new Thread(() -> {
            File file = new File(getContext().getCacheDir(), "update.apk");
            try {
                UpdateDownload.fetch(url, sha, file, percent -> {
                    JSObject step = new JSObject();
                    step.put("percent", percent);
                    notifyListeners("progress", step);
                });
                checkPackage(file);
                commit(file, call);
            } catch (IOException | RuntimeException error) {
                call.reject(error.getMessage() == null ? "Update failed." : error.getMessage());
            } finally {
                file.delete();
            }
        }, "toshokan-update").start();
    }

    /** Refuses a file that is not this app or is not newer than the installed one. */
    private void checkPackage(File file) throws IOException {
        PackageInfo got = getContext().getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), 0);
        PackageInfo mine;
        try {
            mine = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
        } catch (android.content.pm.PackageManager.NameNotFoundException error) {
            throw new IOException("Cannot read installed version.");
        }
        if (got == null || !mine.packageName.equals(got.packageName)) throw new IOException("Not this app.");
        if (PackageInfoCompat.getLongVersionCode(got) <= PackageInfoCompat.getLongVersionCode(mine)) throw new IOException("Not newer.");
    }

    /** Streams the file into an install session and answers the call with Android's first reply. */
    private void commit(File file, PluginCall call) throws IOException {
        PackageInstaller installer = getContext().getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        final String action = getContext().getPackageName() + ".UPDATE_RESULT." + id;
        listen(action, call);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            // The written file must be closed before commit, or Android refuses with "Files still open".
            try (InputStream in = new FileInputStream(file);
                 OutputStream out = session.openWrite("toshokan.apk", 0, file.length())) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
                session.fsync(out);
            }
            Intent back = new Intent(action).setPackage(getContext().getPackageName());
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            session.commit(PendingIntent.getBroadcast(getContext(), id, back, flags).getIntentSender());
        }
    }

    /** Waits for Android's reply. Opens its confirm screen from the app's own screen when it asks, and tells the page the outcome. */
    private void listen(final String action, final PluginCall call) {
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null && getActivity() != null) getActivity().startActivity(confirm);
                    JSObject result = new JSObject();
                    result.put("started", true);
                    result.put("confirm", true);
                    call.resolve(result);
                    return;
                }
                context.unregisterReceiver(this);
                if (status == PackageInstaller.STATUS_SUCCESS) {
                    JSObject result = new JSObject();
                    result.put("started", true);
                    call.resolve(result);
                } else {
                    String why = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    call.reject(why == null || why.isEmpty() ? "Android refused the update." : why);
                }
            }
        };
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED);
    }
}
