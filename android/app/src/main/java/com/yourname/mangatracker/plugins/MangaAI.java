// Sends the person's own AI key to the one company it belongs to, for the AI picks in For You.
// Used by app/platform/ai.js. Only listed https hosts are allowed, redirects are never followed, nothing is logged.
package com.yourname.mangatracker.plugins;

import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "MangaAI")
public class MangaAI extends Plugin {
    private static final List<String> HOSTS = Arrays.asList(
        "generativelanguage.googleapis.com", "api.anthropic.com", "api.openai.com", "api.deepseek.com",
        "openrouter.ai", "api.groq.com", "api.x.ai");
    private static final int MAX_BYTES = 4 * 1024 * 1024;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    /** Resolves {status, text}. status 0 means nothing was reached or the address is not allowed. */
    @PluginMethod
    public void send(PluginCall call) {
        String address = call.getString("url", "");
        String key = call.getString("key", "");
        String body = call.getString("body");
        worker.execute(() -> {
            JSObject result = new JSObject();
            result.put("status", 0);
            result.put("text", "");
            HttpURLConnection connection = null;
            try {
                URL url = new URL(address);
                if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1 || !HOSTS.contains(url.getHost())) {
                    throw new IOException("refused");
                }
                if (key.isEmpty() || key.length() > 500 || (body != null && body.length() > 60000)) throw new IOException("refused");
                connection = (HttpURLConnection) url.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(120000);
                connection.setRequestProperty("User-Agent", "MangaToshokan/1.2");
                connection.setRequestProperty("Accept", "application/json");
                if ("api.anthropic.com".equals(url.getHost())) {
                    connection.setRequestProperty("x-api-key", key);
                    connection.setRequestProperty("anthropic-version", "2023-06-01");
                    connection.setRequestProperty("anthropic-beta", "server-side-fallback-2026-07-01");
                } else {
                    connection.setRequestProperty("Authorization", "Bearer " + key);
                }
                if (body != null) {
                    connection.setRequestMethod("POST");
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream out = connection.getOutputStream()) {
                        out.write(body.getBytes(StandardCharsets.UTF_8));
                    }
                }
                int code = connection.getResponseCode();
                result.put("status", code);
                if (code == 200) {
                    try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        byte[] part = new byte[16384];
                        int count;
                        while (out.size() < MAX_BYTES && (count = in.read(part)) != -1) out.write(part, 0, count);
                        result.put("text", new String(out.toByteArray(), StandardCharsets.UTF_8));
                    }
                }
            } catch (Exception error) {
                // The status already says what happened; the key never appears in any message.
            } finally {
                if (connection != null) connection.disconnect();
            }
            call.resolve(result);
        });
    }
}
