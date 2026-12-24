// Downloads series covers under the app's own name, shrinks them and keeps a copy on the phone,
// so a cover stays even when its website refuses web pages or disappears. Used by app/platform/covers.js.
package com.yourname.mangatracker.plugins;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "MangaCovers")
public class MangaCovers extends Plugin {
    private static final String AGENT = "MangaToshokan/1.2 (Android; personal library)";
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final int WIDTH = 480;
    private final ExecutorService workers = Executors.newFixedThreadPool(4);

    /** Preserves the HTTP status so the caller can tell a dead cover from a temporary failure. */
    private static final class HttpFailure extends IOException {
        private final int status;

        /** Creates a failure for the status returned by the cover host. */
        HttpFailure(int status) {
            super("status " + status);
            this.status = status;
        }
    }

    /** Folder that holds the kept covers; private to this app. */
    private File folder() {
        File dir = new File(getContext().getFilesDir(), "covers");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    /** Gives the kept file for an https cover. On HTTP failure the empty path includes the response status. */
    @PluginMethod
    public void get(PluginCall call) {
        String url = call.getString("url", "");
        long limit = (long) (call.getDouble("limit", 100.0 * 1024 * 1024)).doubleValue();
        workers.execute(() -> {
            JSObject result = new JSObject();
            try {
                File file = new File(folder(), name(url) + ".img");
                if (!file.exists() || file.length() == 0) {
                    save(download(url), file);
                    trim(Math.max(50L * 1024 * 1024, Math.min(500L * 1024 * 1024, limit)), file);
                } else {
                    file.setLastModified(System.currentTimeMillis());
                }
                result.put("path", file.getAbsolutePath());
            } catch (Exception error) {
                result.put("path", "");
                if (error instanceof HttpFailure) result.put("status", ((HttpFailure) error).status);
            }
            call.resolve(result);
        });
    }

    /** Removes every kept cover. */
    @PluginMethod
    public void clear(PluginCall call) {
        workers.execute(() -> {
            File[] files = folder().listFiles();
            if (files != null) for (File file : files) file.delete();
            call.resolve();
        });
    }

    /** A fixed, safe file name for one address. */
    private static String name(String url) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8));
        StringBuilder out = new StringBuilder();
        for (byte b : hash) out.append(String.format("%02x", b));
        return out.toString();
    }

    /** Accepts only https addresses with a normal host name, never a number address, this device or a login in the link. */
    private static URL checked(String address) throws IOException {
        URL url = new URL(address);
        String host = url.getHost();
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || host == null || !host.contains(".")
            || host.equalsIgnoreCase("localhost") || host.endsWith(".local") || host.matches("[0-9.]+") || host.contains(":")) {
            throw new IOException("refused");
        }
        return url;
    }

    /** Reads at most MAX_BYTES, following up to three https redirects. */
    private static byte[] download(String address) throws IOException {
        URL url = checked(address);
        for (int hop = 0; hop < 4; hop++) {
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(20000);
            connection.setRequestProperty("User-Agent", AGENT);
            connection.setRequestProperty("Accept", "image/*");
            try {
                int code = connection.getResponseCode();
                if (code >= 300 && code < 400) {
                    String next = connection.getHeaderField("Location");
                    if (next == null) throw new IOException("bad redirect");
                    url = checked(new URL(url, next).toString());
                    continue;
                }
                if (code != 200) throw new HttpFailure(code);
                try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] part = new byte[16384];
                    int read;
                    while ((read = in.read(part)) != -1) {
                        out.write(part, 0, read);
                        if (out.size() > MAX_BYTES) throw new IOException("too large");
                    }
                    return out.toByteArray();
                }
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }

    /** Checks the bytes are a picture, shrinks it to card size and writes it in one step. */
    private static void save(byte[] data, File file) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
        if (bounds.outWidth < 40 || bounds.outHeight < 40 || (long) bounds.outWidth * bounds.outHeight > 60_000_000L) {
            throw new IOException("not a picture");
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = 1;
        while (bounds.outWidth / (options.inSampleSize * 2) >= WIDTH) options.inSampleSize *= 2;
        Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length, options);
        if (bitmap == null) throw new IOException("not a picture");
        if (bitmap.getWidth() > WIDTH) {
            bitmap = Bitmap.createScaledBitmap(bitmap, WIDTH, Math.max(1, bitmap.getHeight() * WIDTH / bitmap.getWidth()), true);
        }
        File part = new File(file.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            Bitmap.CompressFormat format = Build.VERSION.SDK_INT >= 30 ? Bitmap.CompressFormat.WEBP_LOSSY : Bitmap.CompressFormat.JPEG;
            if (!bitmap.compress(format, 80, out)) throw new IOException("could not save");
        }
        if (!part.renameTo(file)) throw new IOException("could not save");
    }

    /** Over the limit, removes the longest unused covers until 90% is left, never the one just saved. */
    private void trim(long limit, File keep) {
        File[] files = folder().listFiles();
        if (files == null) return;
        long total = 0;
        for (File file : files) total += file.length();
        if (total <= limit) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (File file : files) {
            if (total <= limit * 9 / 10) break;
            if (file.equals(keep)) continue;
            total -= file.length();
            file.delete();
        }
    }
}
