// Android document picker for backups and system chooser for backups and Profile text.
package com.yourname.mangatracker.plugins;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.*;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@CapacitorPlugin(name = "MangaFiles")
public class MangaFiles extends Plugin {
    private static final int LIMIT = 20 * 1024 * 1024;
    private PluginCall pending;

    /** Opens a document picker for JSON or plain text. Cancellation resolves without data. */
    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("accept", "").contains("text/plain") ? "text/*" : "*/*");
        choose(call, intent, "picked");
    }

    /** Opens Save As for the supplied backup text. An OS-level cancellation returns false. */
    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/plain".equals(call.getString("mime")) ? "text/plain" : "application/json");
        intent.putExtra(Intent.EXTRA_TITLE, filename(call));
        choose(call, intent, "saved");
    }

    /** Launches one document picker at a time so callbacks stay attached to their own request. */
    private void choose(PluginCall call, Intent intent, String callback) {
        getActivity().runOnUiThread(() -> {
            if (pending != null) { call.reject("A file picker is already open."); return; }
            try {
                pending = call;
                startActivityForResult(call, intent, callback);
            } catch (RuntimeException error) {
                pending = null;
                call.reject("Could not open the file picker.");
            }
        });
    }

    /** Reads a bounded UTF-8 document granted by the picker. Provider and decoding errors reject. */
    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        Uri uri = returnedDocument(call, result);
        if (uri == null) return;
        getBridge().execute(() -> {
            ContentResolver resolver = getContext().getContentResolver();
            try (InputStream input = resolver.openInputStream(uri)) {
                if (input == null) throw new IOException();
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (bytes.size() + count > LIMIT) throw new IOException();
                    bytes.write(buffer, 0, count);
                }
                String contents = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
                call.resolve(new JSObject().put("name", displayName(uri)).put("text", contents));
            } catch (IOException | RuntimeException error) {
                call.reject("Could not read the selected backup.");
            }
        });
    }

    /** Writes and closes the user-selected document before reporting success. */
    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        Uri uri = returnedDocument(call, result);
        if (uri == null) return;
        getBridge().execute(() -> {
            try {
                byte[] bytes = backupBytes(call);
                try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException();
                    output.write(bytes);
                }
                call.resolve(new JSObject().put("ok", true));
            } catch (IOException | RuntimeException error) {
                call.reject("Could not save the backup.");
            }
        });
    }

    /** Validates picker results, completing cancelled calls here and accepting content URIs only. */
    private Uri returnedDocument(PluginCall call, ActivityResult result) {
        if (call == null || pending != call) return null;
        pending = null;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", true));
            return null;
        }
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (uri == null || !"content".equals(uri.getScheme())) {
            call.reject("The file picker returned an invalid document.");
            return null;
        }
        return uri;
    }

    /** Creates a private cache copy and grants the chosen recipient temporary read access. */
    @PluginMethod
    public void share(PluginCall call) {
        try {
            File directory = new File(getContext().getCacheDir(), "backups");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException();
            removeExpiredShares(directory);
            File share = new File(directory, UUID.randomUUID().toString());
            if (!share.mkdir()) throw new IOException();
            File backup = new File(share, filename(call));
            try (FileOutputStream output = new FileOutputStream(backup)) {
                output.write(backupBytes(call));
            } catch (IOException error) {
                backup.delete();
                share.delete();
                throw error;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", backup);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("application/json");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri("Backup", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, "Share backup"));
            call.resolve(new JSObject().put("ok", true));
        } catch (IOException | RuntimeException error) {
            call.reject("Could not share the backup.");
        }
    }

    /** Sends only the supplied plain text to Android's chooser and rejects if it cannot launch. */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text", "");
        getActivity().runOnUiThread(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text);
                getActivity().startActivity(Intent.createChooser(send, "Share profile"));
                call.resolve(new JSObject().put("ok", true));
            } catch (RuntimeException error) {
                call.reject("Could not share the profile.");
            }
        });
    }

    /** Returns the provider name when available, with a neutral fallback for unnamed documents. */
    private String displayName(Uri uri) {
        try (Cursor row = getContext().getContentResolver().query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (row != null && row.moveToFirst() && !row.isNull(0)) return row.getString(0);
        }
        return "backup.json";
    }

    /** Limits output names to one portable path component and bounds its length. */
    private String filename(PluginCall call) {
        String value = call.getString("filename", "backup.json");
        return value.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,95}") ? value : "backup.json";
    }

    /** Encodes text using the same size limit the restore picker enforces. */
    private byte[] backupBytes(PluginCall call) throws IOException {
        String value = call.getString("text", "");
        if (value.length() > LIMIT) throw new IOException();
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > LIMIT) throw new IOException();
        return bytes;
    }

    /** Deletes day-old cache copies one directory deep. Recent recipients retain time to read. */
    private void removeExpiredShares(File directory) {
        File[] shares = directory.listFiles();
        if (shares == null) return;
        long cutoff = System.currentTimeMillis() - 86_400_000L;
        for (File share : shares) {
            if (share.lastModified() >= cutoff) continue;
            File[] contents = share.listFiles();
            if (contents != null) for (File file : contents) file.delete();
            share.delete();
        }
    }
}
