// Reads one public series page or catalogue answer as text, under the app's own name, for autofill.
// Used by app/platform/pages.js. It follows no sign-in, sends no cookies and never tries to get past a refusal.
package com.yourname.mangatracker.plugins;

import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "MangaPages")
public class MangaPages extends Plugin {
    private static final String AGENT = "MangaToshokan/1.2 (Android; personal library)";
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    /** The only places a question may be sent to (a body means POST). */
    private static final List<String> SEARCH_HOSTS = Arrays.asList("api.mangaupdates.com", "graphql.anilist.co");
    private final ExecutorService workers = Executors.newFixedThreadPool(2);

    /** Resolves {text} for an https page or API answer, or {text:""} when it cannot be read. */
    @PluginMethod
    public void text(PluginCall call) {
        String address = call.getString("url", "");
        String body = call.getString("body");
        workers.execute(() -> {
            JSObject result = new JSObject();
            try {
                result.put("text", read(address, body));
            } catch (Exception error) {
                result.put("text", "");
            }
            call.resolve(result);
        });
    }

    /** Accepts only https addresses of public computers, never this device or the home network. */
    private static URL checked(String address) throws IOException {
        URL url = new URL(address);
        String host = url.getHost();
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || host == null || !host.contains(".")) {
            throw new IOException("refused");
        }
        for (InetAddress ip : InetAddress.getAllByName(host)) {
            if (ip.isLoopbackAddress() || ip.isSiteLocalAddress() || ip.isLinkLocalAddress() || ip.isAnyLocalAddress() || ip.isMulticastAddress()) {
                throw new IOException("refused");
            }
        }
        return url;
    }

    /** One request with up to three https redirects (none for a question), at most MAX_BYTES of answer. */
    private static String read(String address, String body) throws IOException {
        URL url = checked(address);
        if (body != null && (!SEARCH_HOSTS.contains(url.getHost()) || body.length() > 4000)) throw new IOException("refused");
        for (int hop = 0; hop < 4; hop++) {
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(15000);
            connection.setRequestProperty("User-Agent", AGENT);
            connection.setRequestProperty("Accept", "text/html,application/json");
            try {
                if (body != null) {
                    connection.setRequestMethod("POST");
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream out = connection.getOutputStream()) {
                        out.write(body.getBytes(StandardCharsets.UTF_8));
                    }
                }
                int code = connection.getResponseCode();
                if (code >= 300 && code < 400 && body == null) {
                    String next = connection.getHeaderField("Location");
                    if (next == null) throw new IOException("bad redirect");
                    url = checked(new URL(url, next).toString());
                    continue;
                }
                if (code != 200) throw new IOException("status " + code);
                try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] part = new byte[16384];
                    int count;
                    while (out.size() < MAX_BYTES && (count = in.read(part)) != -1) out.write(part, 0, count);
                    return new String(out.toByteArray(), StandardCharsets.UTF_8);
                }
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }
}
