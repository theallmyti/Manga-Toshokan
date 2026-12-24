// Downloads a release APK from the one allowed GitHub release page and checks its checksum.
package com.yourname.mangatracker.plugins;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

final class UpdateDownload {
    /** The only place an update may start from. */
    static final String START = "https://github.com/theallmyti/Toshokan-Releases/releases/download/";
    private static final int MAX_BYTES = 80 * 1024 * 1024;
    private static final int MAX_REDIRECTS = 4;

    private UpdateDownload() {}

    /** Told how much of the download has arrived, 0 to 100. */
    interface Progress {
        void at(int percent);
    }

    /** True for the GitHub hosts a release download may be sent to. */
    private static boolean allowedHost(String host) {
        return "github.com".equals(host) || "objects.githubusercontent.com".equals(host)
            || "release-assets.githubusercontent.com".equals(host);
    }

    /** Downloads the APK into target, following redirects only between allowed GitHub hosts, then checks the sha256 text if given. */
    static void fetch(String address, String sha256, File target, Progress progress) throws IOException {
        if (address == null || !address.startsWith(START)) throw new IOException("Update address refused.");
        String next = address;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            URL url = new URL(next);
            if (!"https".equals(url.getProtocol()) || !allowedHost(url.getHost()) || url.getUserInfo() != null) {
                throw new IOException("Update address refused.");
            }
            HttpURLConnection link = (HttpURLConnection) url.openConnection();
            link.setInstanceFollowRedirects(false);
            link.setConnectTimeout(15000);
            link.setReadTimeout(30000);
            int code = link.getResponseCode();
            if (code >= 300 && code < 400) {
                String where = link.getHeaderField("Location");
                link.disconnect();
                if (where == null) throw new IOException("Bad redirect.");
                next = new URL(url, where).toString();
                continue;
            }
            if (code != 200) throw new IOException("Download failed.");
            save(link, target, progress);
            check(target, sha256);
            return;
        }
        throw new IOException("Too many redirects.");
    }

    /** Writes the reply body to target, stopping if it is larger than any real app. */
    private static void save(HttpURLConnection link, File target, Progress progress) throws IOException {
        long total = 0;
        long size = link.getContentLength();
        int told = -1;
        try (InputStream in = link.getInputStream(); FileOutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[16384];
            int n;
            while ((n = in.read(buffer)) > 0) {
                total += n;
                if (total > MAX_BYTES) throw new IOException("File too large.");
                out.write(buffer, 0, n);
                int percent = size > 0 ? (int) Math.min(100, total * 100 / size) : -1;
                if (percent / 10 > told / 10) {
                    told = percent;
                    progress.at(percent);
                }
            }
        } finally {
            link.disconnect();
        }
    }

    /** Throws when the file's sha256 differs from the published one. A missing checksum is refused. */
    private static void check(File file, String expected) throws IOException {
        if (expected == null || !expected.matches("(?i)[0-9a-f]{64}")) throw new IOException("No checksum.");
        try (InputStream in = new java.io.FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[16384];
            int n;
            while ((n = in.read(buffer)) > 0) digest.update(buffer, 0, n);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format(Locale.US, "%02x", b));
            if (!hex.toString().equalsIgnoreCase(expected)) throw new IOException("Checksum does not match.");
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IOException("Cannot check file.");
        }
    }
}
