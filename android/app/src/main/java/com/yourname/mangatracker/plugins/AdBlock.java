// Ad and jump blocking rules for the in-app reader: the block list, host matching and site comparison. Used by ReaderSheet.
package com.yourname.mangatracker.plugins;

import android.content.Context;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.zip.GZIPInputStream;

final class AdBlock {
    /** Outcomes of {@link #verdict}. */
    static final int ALLOW = 0;      // let the navigation happen
    static final int BLOCK = 1;      // refuse it quietly
    static final int BLOCK_ASK = 2;  // refuse it but offer "Open" (a tap that jumps to another site)

    private static final String ASSET = "adblock/hosts.txt.gz";
    private static final String ASSET_UNPACKED = "adblock/hosts.txt";
    private static volatile Set<String> list = null;
    private static boolean loading = false;

    private AdBlock() {}

    /**
     * Loads the block list once per process on a background thread. Until it is done the list is null and nothing is
     * blocked, so a page never waits for it. A missing or broken asset leaves the list null (nothing blocked).
     */
    static synchronized void ensureLoaded(Context context) {
        if (list != null || loading) return;
        loading = true;
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            Set<String> set = new HashSet<>(131072);
            try (BufferedReader in = new BufferedReader(new InputStreamReader(open(app), StandardCharsets.UTF_8))) {
                String line;
                while ((line = in.readLine()) != null) {
                    line = line.trim();
                    if (!line.isEmpty()) set.add(line);
                }
                list = set;
            } catch (Exception ignored) {
                // no list: everything is let through
            } finally {
                synchronized (AdBlock.class) { loading = false; }
            }
        }, "adblock-load").start();
    }

    /**
     * Opens the list. The Android build tools may unpack a ".gz" asset and drop the extension, so both names are tried and the
     * gzip header decides whether to unzip.
     */
    private static InputStream open(Context app) throws IOException {
        InputStream raw;
        try {
            raw = app.getAssets().open(ASSET);
        } catch (IOException missing) {
            raw = app.getAssets().open(ASSET_UNPACKED);
        }
        BufferedInputStream in = new BufferedInputStream(raw, 65536);
        in.mark(2);
        int a = in.read();
        int b = in.read();
        in.reset();
        return a == 0x1f && b == 0x8b ? new GZIPInputStream(in) : in;
    }

    /** True once the list is in memory. */
    static boolean ready() {
        return list != null;
    }

    /** Lower-case host without a leading "www.", or "" for null. */
    static String clean(String host) {
        if (host == null) return "";
        String h = host.toLowerCase(Locale.ROOT);
        while (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        return h.startsWith("www.") ? h.substring(4) : h;
    }

    /**
     * The "site" a host belongs to, so mirrors count as one: every comix.* is "comix", aquamanga.* and aquareader.* are "aqua",
     * mangadex.org and mangadex.network are "mangadex"; anything else is its registrable domain (the last two labels, or three
     * after a short second-level such as co.uk). Result is "" for an empty host.
     */
    static String site(String host) {
        String h = clean(host);
        if (h.isEmpty()) return "";
        String[] p = h.split("\\.");
        int n = p.length;
        for (int i = 0; i < n - 1; i++) {
            if (n - i - 1 > 2) continue; // what follows the name must look like a TLD (one or two labels)
            if (p[i].equals("comix")) return "comix";
            if (p[i].equals("aquamanga") || p[i].equals("aquareader")) return "aqua";
        }
        if (h.equals("mangadex.org") || h.endsWith(".mangadex.org") || h.equals("mangadex.network") || h.endsWith(".mangadex.network")) {
            return "mangadex";
        }
        if (n <= 2) return h;
        boolean shortSecond = p[n - 1].length() == 2 && (p[n - 2].equals("co") || p[n - 2].equals("com")
            || p[n - 2].equals("org") || p[n - 2].equals("net") || p[n - 2].equals("gov") || p[n - 2].equals("ac"));
        return shortSecond && n >= 3 ? p[n - 3] + "." + p[n - 2] + "." + p[n - 1] : p[n - 2] + "." + p[n - 1];
    }

    /** True for hosts that are never blocked: the reading sites, their image hosts, Cloudflare's check and the open page's own site. */
    static boolean neverBlock(String host, String pageHost) {
        String h = clean(host);
        if (h.isEmpty()) return false;
        String s = site(h);
        if (s.equals("comix") || s.equals("aqua") || s.equals("mangadex")) return true;
        if (h.equals("challenges.cloudflare.com")) return true;
        String page = site(pageHost);
        return !page.isEmpty() && page.equals(s);
    }

    /** True when the host or any parent domain (a.b.ads.com, b.ads.com, ads.com) is in the list. */
    static boolean onList(String host, Set<String> set) {
        if (set == null) return false;
        String h = clean(host);
        while (!h.isEmpty()) {
            if (set.contains(h)) return true;
            int dot = h.indexOf('.');
            if (dot < 0 || h.indexOf('.', dot + 1) < 0) return false; // never test a bare TLD
            h = h.substring(dot + 1);
        }
        return false;
    }

    /** Whether a sub-resource request to this host is blocked, using the loaded list. */
    static boolean blocks(String host, String pageHost) {
        return !neverBlock(host, pageHost) && onList(host, list);
    }

    /** Same as {@link #verdict(String, String, boolean, boolean, Set)} with the loaded list. */
    static int verdict(String targetHost, String pageHost, boolean gesture, boolean redirect) {
        return verdict(targetHost, pageHost, gesture, redirect, list);
    }

    /**
     * Decides a main-frame navigation to another address. Listed hosts are blocked. A server redirect is allowed (the first hop was
     * already judged). A different site without a tap is blocked quietly; with a tap it is blocked but offered via "Open", unless it
     * is a never-block host. Same site and never-block hosts are allowed.
     */
    static int verdict(String targetHost, String pageHost, boolean gesture, boolean redirect, Set<String> set) {
        if (neverBlock(targetHost, pageHost)) return ALLOW;
        if (onList(targetHost, set)) return BLOCK;
        if (redirect) return ALLOW;
        String target = site(targetHost);
        String page = site(pageHost);
        if (target.isEmpty() || page.isEmpty() || target.equals(page)) return ALLOW;
        return gesture ? BLOCK_ASK : BLOCK;
    }
}
