// In-app Android WebView checker and user verification sheet using the app's persistent CookieManager.
// Used by app/platform/browser.js. Never bypasses bot checks; returns only extracted chapter metadata.
package com.yourname.mangatracker.plugins;

import android.app.Activity;
import android.app.Dialog;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.http.SslError;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

@CapacitorPlugin(name = "MangaBrowser")
public class MangaBrowser extends Plugin {
    private static final long CHECK_TIMEOUT_MS = 25_000L;
    private static final long SETTLE_DELAY_MS = 800L;
    private static final long VISIBLE_SETTLE_MS = 700L;
    private static final long VISIBLE_POLL_MS = 1_200L;
    private static final int MAX_CHAPTERS = 300;
    private static final double MAX_CHAPTER = 999_999.999;

    private static final Set<String> LOCAL_HOSTS = new HashSet<>(
        Arrays.asList("localhost", "local", "internal", "lan")
    );
    private static final Set<String> BLOCKED_EXTENSIONS = new HashSet<>(
        Arrays.asList(
            ".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".bmp", ".ico", ".svg",
            ".mp4", ".webm", ".mkv", ".mp3", ".ogg", ".wav", ".m3u8", ".ts",
            ".woff", ".woff2", ".ttf", ".otf", ".eot"
        )
    );

    /** Kept identical to BROWSER_EXTRACT_SOURCE in app/core/browser-chapters.js. */
    private static final String EXTRACT_FN =
        "function extractBrowserPage(doc, pageUrl) {\n" +
        "  const MAX_CHAPTER = 999999.999;\n" +
        "  const MAX_CHAPTERS = 300;\n" +
        "  const TEXT_RE = /(?:^|[\\s\\-\\u2013\\u2014:|/\\[(#])(?:chapter|chap|ch\\.?|episode|ep\\.?)\\s*[:.#\\-_]?\\s*(\\d{1,6}(?:\\.\\d{1,3})?)(?=$|[\\s\\-\\u2013\\u2014:|/\\])!,])/i;\n" +
        "  const HREF_RE = /(?:^|[/_-])(?:chapter|chap|ch|episode|ep)[-_/.]?(\\d{1,6}(?:\\.\\d{1,3})?)(?=$|[/_.\\-?#])/i;\n" +
        "  const CHALLENGE_SEL = '.cf-turnstile,[name=\"cf-turnstile-response\"],input[name=\"cf_chl_opt\"],#cf-wrapper,#challenge-form,#challenge-running,#cf-challenge-running,#challenge-stage,iframe[src*=\"challenges.cloudflare.com\"],iframe[src*=\"turnstile\"]';\n" +
        "  const CHALLENGE_TEXT_RE = /\\b(browser verification|just a moment|verify you are human|please verify you are a human|checking your browser|checking if the site connection is secure|enable javascript and cookies to continue|ddos-guard)\\b/i;\n" +
        "\n" +
        "  const baseHref = (() => {\n" +
        "    const raw = pageUrl || (doc && doc.location && doc.location.href) || '';\n" +
        "    try {\n" +
        "      const u = new URL(String(raw));\n" +
        "      return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';\n" +
        "    } catch {\n" +
        "      return '';\n" +
        "    }\n" +
        "  })();\n" +
        "\n" +
        "  /** Parses a strict non-negative chapter number with up to 3 decimals. */\n" +
        "  const strictNum = (raw) => {\n" +
        "    const s = String(raw ?? '').trim();\n" +
        "    if (!/^\\d{1,6}(?:\\.\\d{1,3})?$/.test(s)) return null;\n" +
        "    const n = Math.round(Number(s) * 1000) / 1000;\n" +
        "    return Number.isFinite(n) && n >= 0 && n <= MAX_CHAPTER ? n : null;\n" +
        "  };\n" +
        "\n" +
        "  /** Extracts a chapter number from visible anchor or heading text. */\n" +
        "  const chapterFromText = (raw) => {\n" +
        "    const s = String(raw ?? '').replace(/\\s+/g, ' ').trim();\n" +
        "    if (!s) return null;\n" +
        "    const m = TEXT_RE.exec(s);\n" +
        "    if (m) return strictNum(m[1]);\n" +
        "    const hash = /^#\\s*(\\d{1,6}(?:\\.\\d{1,3})?)(?=$|[\\s\\-\\u2013\\u2014:|])/.exec(s);\n" +
        "    return hash ? strictNum(hash[1]) : null;\n" +
        "  };\n" +
        "\n" +
        "  /** Extracts a chapter number from a URL path or query parameter. */\n" +
        "  const chapterFromHref = (href) => {\n" +
        "    try {\n" +
        "      const u = new URL(href);\n" +
        "      for (const key of ['chapter', 'ch']) {\n" +
        "        const qp = strictNum(u.searchParams.get(key));\n" +
        "        if (qp !== null) return qp;\n" +
        "      }\n" +
        "      const m = HREF_RE.exec(u.pathname);\n" +
        "      return m ? strictNum(m[1]) : null;\n" +
        "    } catch {\n" +
        "      return null;\n" +
        "    }\n" +
        "  };\n" +
        "\n" +
        "  /** Resolves a candidate link to a safe https URL or '' if unsafe/non-https. */\n" +
        "  const safeHttps = (raw) => {\n" +
        "    const s = String(raw ?? '').trim();\n" +
        "    if (!s || s.startsWith('#') || /^(?:javascript|data|vbscript|mailto|tel):/i.test(s)) return '';\n" +
        "    try {\n" +
        "      const u = baseHref ? new URL(s, baseHref) : new URL(s);\n" +
        "      return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';\n" +
        "    } catch {\n" +
        "      return '';\n" +
        "    }\n" +
        "  };\n" +
        "\n" +
        "  const byChapter = new Map();\n" +
        "\n" +
        "  /** Records one candidate chapter, keeping the cleaner URL/text when duplicates appear. */\n" +
        "  const add = (num, url, text) => {\n" +
        "    if (num === null || !Number.isFinite(num) || num < 0 || num > MAX_CHAPTER) return;\n" +
        "    if (!url) return;\n" +
        "    const cleanText = String(text ?? '').replace(/\\s+/g, ' ').trim().slice(0, 200);\n" +
        "    const existing = byChapter.get(num);\n" +
        "    if (!existing) {\n" +
        "      byChapter.set(num, { chapter: num, url, text: cleanText });\n" +
        "      return;\n" +
        "    }\n" +
        "    const existingSpecific = existing.url !== baseHref;\n" +
        "    const nextSpecific = url !== baseHref;\n" +
        "    if ((!existingSpecific && nextSpecific) || (existingSpecific === nextSpecific && !existing.text && cleanText)) {\n" +
        "      byChapter.set(num, { chapter: num, url, text: cleanText || existing.text });\n" +
        "    }\n" +
        "  };\n" +
        "\n" +
        "  if (doc && typeof doc.querySelectorAll === 'function') {\n" +
        "    for (const a of doc.querySelectorAll('a[href]')) {\n" +
        "      const rawHref = a.getAttribute('href');\n" +
        "      const href = safeHttps(rawHref);\n" +
        "      if (!href) continue;\n" +
        "      const text = String(a.textContent || '').replace(/\\s+/g, ' ').trim();\n" +
        "      let attr = a.getAttribute('data-chapter');\n" +
        "      if (!attr && typeof a.closest === 'function') {\n" +
        "        const hostEl = a.closest('[data-chapter]');\n" +
        "        if (hostEl && typeof hostEl.querySelectorAll === 'function' && hostEl.querySelectorAll('a[href]').length <= 2) {\n" +
        "          attr = hostEl.getAttribute('data-chapter');\n" +
        "        }\n" +
        "      }\n" +
        "      let num = attr != null ? (strictNum(attr) ?? chapterFromText(attr)) : null;\n" +
        "      if (num === null) num = chapterFromText(text);\n" +
        "      if (num === null) num = chapterFromHref(href);\n" +
        "      if (num === null) {\n" +
        "        const bare = strictNum(text);\n" +
        "        if (bare !== null) {\n" +
        "          try {\n" +
        "            const path = new URL(href).pathname.replace(/\\/+$/, '');\n" +
        "            if (path.endsWith('/' + text.trim())) num = bare;\n" +
        "          } catch { /* ignore */ }\n" +
        "        }\n" +
        "      }\n" +
        "      if (num !== null) add(num, href, text);\n" +
        "    }\n" +
        "\n" +
        "    for (const el of doc.querySelectorAll('[data-chapter]')) {\n" +
        "      const attr = el.getAttribute('data-chapter');\n" +
        "      const num = strictNum(attr) ?? chapterFromText(attr);\n" +
        "      if (num === null) continue;\n" +
        "      const ownHref = el.tagName === 'A' ? safeHttps(el.getAttribute('href')) : '';\n" +
        "      const childAnchor = !ownHref && typeof el.querySelector === 'function' ? el.querySelector('a[href]') : null;\n" +
        "      const url = ownHref || (childAnchor ? safeHttps(childAnchor.getAttribute('href')) : '') || baseHref;\n" +
        "      const text = String((childAnchor && childAnchor.textContent) || el.textContent || '').replace(/\\s+/g, ' ').trim();\n" +
        "      add(num, url, text);\n" +
        "    }\n" +
        "\n" +
        "    /** Recursively inspects JSON-LD nodes for chapter items while skipping breadcrumbs. */\n" +
        "    const walkJsonLd = (node, inChapterList, depth) => {\n" +
        "      if (!node || typeof node !== 'object' || depth > 8) return;\n" +
        "      if (Array.isArray(node)) {\n" +
        "        for (const item of node) walkJsonLd(item, inChapterList, depth + 1);\n" +
        "        return;\n" +
        "      }\n" +
        "      const typeVal = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');\n" +
        "      if (/BreadcrumbList/i.test(typeVal)) return;\n" +
        "      const isChapterType = /\\b(Chapter|ComicIssue|PublicationIssue|Episode)\\b/i.test(typeVal);\n" +
        "      const isListType = /\\b(ItemList|ComicStory|Book|Manga|Series)\\b/i.test(typeVal);\n" +
        "      const url = safeHttps(node.url || node['@id']) || baseHref;\n" +
        "      const label = String(node.name || node.headline || '').trim();\n" +
        "      if (node.chapterNumber !== undefined && node.chapterNumber !== null) {\n" +
        "        const num = strictNum(node.chapterNumber) ?? chapterFromText(node.chapterNumber);\n" +
        "        if (num !== null) add(num, url, label || `Chapter ${num}`);\n" +
        "      } else if (isChapterType && node.issueNumber !== undefined && node.issueNumber !== null) {\n" +
        "        const num = strictNum(node.issueNumber) ?? chapterFromText(node.issueNumber);\n" +
        "        if (num !== null) add(num, url, label || `Chapter ${num}`);\n" +
        "      } else if (isChapterType || inChapterList) {\n" +
        "        const num = chapterFromText(label) ?? (node.url ? chapterFromHref(url) : null);\n" +
        "        if (num !== null) add(num, url, label);\n" +
        "      }\n" +
        "      if (node.hasPart) walkJsonLd(node.hasPart, true, depth + 1);\n" +
        "      if (node.itemListElement) walkJsonLd(node.itemListElement, isListType || inChapterList, depth + 1);\n" +
        "      if (node.item) walkJsonLd(node.item, inChapterList, depth + 1);\n" +
        "      if (node['@graph']) walkJsonLd(node['@graph'], inChapterList, depth + 1);\n" +
        "      if (node.mainEntity) walkJsonLd(node.mainEntity, inChapterList, depth + 1);\n" +
        "    };\n" +
        "\n" +
        "    for (const script of doc.querySelectorAll('script[type=\"application/ld+json\"]')) {\n" +
        "      try {\n" +
        "        walkJsonLd(JSON.parse(script.textContent || ''), false, 0);\n" +
        "      } catch {\n" +
        "        // Ignore invalid JSON-LD blocks.\n" +
        "      }\n" +
        "    }\n" +
        "  }\n" +
        "\n" +
        "  const title = String((doc && doc.title) || '').replace(/\\s+/g, ' ').trim().slice(0, 200);\n" +
        "  const bodyText = String((doc && doc.body && (doc.body.innerText || doc.body.textContent)) || '')\n" +
        "    .replace(/\\s+/g, ' ').trim().slice(0, 4000);\n" +
        "  const hasChallengeDom = Boolean(doc && typeof doc.querySelectorAll === 'function' && doc.querySelectorAll(CHALLENGE_SEL).length > 0);\n" +
        "  const hasChallengeText = CHALLENGE_TEXT_RE.test(title) || CHALLENGE_TEXT_RE.test(bodyText);\n" +
        "  const chapters = Array.from(byChapter.values())\n" +
        "    .sort((a, b) => b.chapter - a.chapter)\n" +
        "    .slice(0, MAX_CHAPTERS);\n" +
        "\n" +
        "  if ((hasChallengeText && (hasChallengeDom || chapters.length === 0)) || (hasChallengeDom && chapters.length === 0)) {\n" +
        "    return { blocked: true, reason: 'bot_check', title, chapters: [] };\n" +
        "  }\n" +
        "  return { blocked: false, reason: '', title, chapters };\n" +
        "}";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService dnsWorkers = Executors.newFixedThreadPool(2);
    private final Object queueLock = new Object();
    private final ArrayDeque<BrowserTask> queue = new ArrayDeque<>();
    private BrowserTask activeTask = null;
    private volatile boolean inForeground = true;
    private volatile boolean destroyed = false;
    /** The open reader, if any. Only touched on the main thread. */
    private ReaderSheet reader = null;

    /** Represents one serialised check or visible verification sheet request. */
    private static final class BrowserTask {
        final PluginCall call;
        final String url;
        final String host;
        final boolean visible;
        volatile boolean finished = false;
        WebView webView;
        Dialog dialog;
        ProgressBar progressBar;
        int mainFrameHttpStatus = 0;
        boolean mainFrameNetworkError = false;
        String lastTitle = "";
        Runnable timeoutRunnable;
        Runnable settleRunnable;
        Runnable pollRunnable;

        BrowserTask(PluginCall call, String url, String host, boolean visible) {
            this.call = call;
            this.url = url;
            this.host = host;
            this.visible = visible;
        }
    }

    /** Tracks foreground state so WebView checks start again when the user returns. */
    @Override
    protected void handleOnStart() {
        inForeground = true;
    }

    /** Resumes any visible verification WebView when the activity returns to the foreground. */
    @Override
    protected void handleOnResume() {
        inForeground = true;
        mainHandler.post(() -> { if (reader != null) reader.resume(); });
        mainHandler.post(() -> {
            BrowserTask task = currentTask();
            if (task != null && task.visible && task.webView != null && !task.finished) {
                task.webView.onResume();
                task.webView.resumeTimers();
            }
        });
    }

    /** Pauses an open visible WebView when the activity loses focus. */
    @Override
    protected void handleOnPause() {
        mainHandler.post(() -> {
            if (reader != null) reader.pause();
            BrowserTask task = currentTask();
            if (task != null && task.visible && task.webView != null && !task.finished) {
                CookieManager.getInstance().flush();
                task.webView.onPause();
            }
        });
    }

    /** Stops background WebView execution immediately when the app leaves the foreground. */
    @Override
    protected void handleOnStop() {
        inForeground = false;
        mainHandler.post(() -> abortSilentTasks("background"));
    }

    /** Tears down any active or queued WebViews and dialogs when the plugin is destroyed. */
    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        inForeground = false;
        dnsWorkers.shutdownNow();
        mainHandler.post(() -> {
            if (reader != null) reader.close();
            ArrayDeque<BrowserTask> pending = new ArrayDeque<>();
            BrowserTask current;
            synchronized (queueLock) {
                current = activeTask;
                activeTask = null;
                pending.addAll(queue);
                queue.clear();
            }
            if (current != null) {
                finishTask(current, emptyResult(false, "destroyed", current.lastTitle));
            }
            while (!pending.isEmpty()) {
                BrowserTask task = pending.poll();
                if (task != null && !task.finished) {
                    task.finished = true;
                    task.call.resolve(emptyResult(false, "destroyed", ""));
                }
            }
        });
    }

    /** Silently loads one public https series page in a 1x1 WebView and returns extracted chapters or bot_check. */
    @PluginMethod
    public void check(PluginCall call) {
        enqueue(call, false);
    }

    /** Opens a visible in-app verification sheet with a Done button using the same persistent CookieManager. */
    @PluginMethod
    public void open(PluginCall call) {
        enqueue(call, true);
    }

    /**
     * Opens the full-screen reader on an http(s) page. Resolves with { opened, url, title } when the user closes it
     * (url/title are the last page seen), or { opened: false, reason } when it could not open.
     * Optional "series" { title, status, chapter, detected, cover } fills the bottom sheet; without it (private series) the sheet
     * shows only the page. Emits "readerPage" { url, title } on page changes and "readerMark" { chapter } when the primary button is tapped
     * and "readerSet" { chapter } when the person saves a chapter in the card's Set chapter dialog.
     * Independent of the silent-check queue; opening a new reader closes any previous one.
     */
    @PluginMethod
    public void read(PluginCall call) {
        final URI uri;
        try {
            uri = validateUrl(call.getString("url", ""), true);
        } catch (IOException error) {
            call.resolve(readerRefusal("bad_url"));
            return;
        }
        // Series details: text, plus an optional https cover address the sheet fetches itself (a book icon shows until then).
        final JSObject series = call.getObject("series");
        final boolean hasSeries = series != null && series.has("title");
        final String seriesTitle = hasSeries ? clip(series.optString("title", ""), 200) : "";
        final String seriesStatus = hasSeries ? clip(series.optString("status", ""), 40) : "";
        final double seriesChapter = hasSeries ? finiteChapter(series.optDouble("chapter", 0)) : 0;
        final double seriesDetected = hasSeries ? finiteChapter(series.optDouble("detected", 0)) : 0;
        final String seriesCover = hasSeries ? clip(series.optString("cover", ""), 2000) : "";
        // Other links for the same series, opened in order if this site does not answer (each one checked like url).
        final java.util.List<String> fallbackUrls = new java.util.ArrayList<>();
        try {
            com.getcapacitor.JSArray list = call.getArray("fallbacks");
            if (list != null) {
                for (int i = 0; i < list.length() && fallbackUrls.size() < 8; i++) {
                    try {
                        fallbackUrls.add(validateUrl(list.optString(i, ""), true).toASCIIString());
                    } catch (IOException ignored) {
                        // a bad link is skipped, the others still count
                    }
                }
            }
        } catch (Exception ignored) {
            // no fallbacks given
        }
        mainHandler.post(() -> {
            Activity activity = getActivity();
            if (destroyed || !isActivityInForeground() || activity == null) {
                call.resolve(readerRefusal("background"));
                return;
            }
            if (reader != null) reader.close();
            final ReaderSheet[] holder = new ReaderSheet[1];
            final boolean[] failedToShow = new boolean[1];
            ReaderSheet sheet = new ReaderSheet(activity, uri.toASCIIString(), seriesTitle, seriesStatus,
                seriesChapter, seriesDetected, hasSeries, seriesCover, new ReaderSheet.Listener() {
                @Override
                public void onPage(String url, String title) {
                    JSObject data = new JSObject();
                    data.put("url", url);
                    data.put("title", title == null ? "" : title);
                    notifyListeners("readerPage", data);
                }

                @Override
                public void onMark(double chapter) {
                    JSObject data = new JSObject();
                    data.put("chapter", chapter);
                    notifyListeners("readerMark", data);
                }

                @Override
                public void onSet(double chapter) {
                    JSObject data = new JSObject();
                    data.put("chapter", chapter);
                    notifyListeners("readerSet", data);
                }

                @Override
                public void onClosed(String url, String title) {
                    if (reader == holder[0]) reader = null;
                    if (failedToShow[0]) {
                        call.resolve(readerRefusal("failed"));
                        return;
                    }
                    JSObject out = new JSObject();
                    out.put("opened", true);
                    out.put("url", url == null ? "" : url);
                    out.put("title", title == null ? "" : title);
                    call.resolve(out);
                }
            });
            holder[0] = sheet;
            reader = sheet;
            sheet.setFallbacks(fallbackUrls);
            try {
                sheet.show();
            } catch (RuntimeException error) {
                failedToShow[0] = true;
                sheet.close();
            }
        });
    }

    /** Updates the open reader's series block: { status?, chapter, detected }. detected is 0 when no newer chapter was seen. */
    @PluginMethod
    public void setSeries(PluginCall call) {
        final String status = clip(call.getString("status", ""), 40);
        final double chapter = finiteChapter(call.getDouble("chapter", 0.0));
        final double detected = finiteChapter(call.getDouble("detected", 0.0));
        mainHandler.post(() -> {
            if (reader != null) reader.setSeries(status, chapter, detected);
        });
        call.resolve();
    }

    /** Trims text to a maximum length. */
    private static String clip(String text, int max) {
        if (text == null) return "";
        String trimmed = text.trim();
        return trimmed.length() > max ? trimmed.substring(0, max) : trimmed;
    }

    /** A chapter number in range, else 0. */
    private static double finiteChapter(double value) {
        return Double.isNaN(value) || Double.isInfinite(value) || value < 0 || value > MAX_CHAPTER ? 0 : value;
    }

    /** Builds the result for a reader that could not open. */
    private static JSObject readerRefusal(String reason) {
        JSObject out = new JSObject();
        out.put("opened", false);
        out.put("reason", reason);
        return out;
    }

    /** Validates the URL, checks foreground status, verifies public DNS off-thread, and queues the WebView task. */
    private void enqueue(PluginCall call, boolean visible) {
        String rawUrl = call.getString("url", "");
        if (!isActivityInForeground()) {
            call.resolve(emptyResult(false, "background", ""));
            return;
        }
        final URI validUri;
        try {
            validUri = validateUrlSyntax(rawUrl);
        } catch (IOException error) {
            call.resolve(emptyResult(false, "bad_url", ""));
            return;
        }
        final String safeUrl = validUri.toASCIIString();
        final String host = validUri.getHost().toLowerCase(Locale.US);

        dnsWorkers.execute(() -> {
            if (destroyed) {
                call.resolve(emptyResult(false, "destroyed", ""));
                return;
            }
            try {
                verifyPublicDns(host);
            } catch (UnknownHostException error) {
                call.resolve(emptyResult(false, "network", ""));
                return;
            } catch (IOException error) {
                call.resolve(emptyResult(false, "bad_url", ""));
                return;
            }
            mainHandler.post(() -> {
                if (destroyed) {
                    call.resolve(emptyResult(false, "destroyed", ""));
                    return;
                }
                if (!isActivityInForeground()) {
                    call.resolve(emptyResult(false, "background", ""));
                    return;
                }
                BrowserTask task = new BrowserTask(call, safeUrl, host, visible);
                boolean startNow;
                synchronized (queueLock) {
                    queue.add(task);
                    startNow = activeTask == null;
                }
                if (startNow) {
                    drainQueue();
                }
            });
        });
    }

    /** Starts the next serialised WebView task if the slot is free. */
    private void drainQueue() {
        while (true) {
            BrowserTask next;
            synchronized (queueLock) {
                if (activeTask != null || queue.isEmpty()) return;
                next = queue.poll();
                if (next == null || next.finished) continue;
                activeTask = next;
            }
            if (destroyed) {
                finishTask(next, emptyResult(false, "destroyed", ""));
                continue;
            }
            if (!isActivityInForeground()) {
                finishTask(next, emptyResult(false, "background", ""));
                continue;
            }
            startTask(next);
            return;
        }
    }

    /** Attaches and loads either the silent 1x1 WebView or the visible verification Dialog. */
    private void startTask(BrowserTask task) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            finishTask(task, emptyResult(false, "background", ""));
            return;
        }
        try {
            WebView webView = new WebView(activity);
            task.webView = webView;
            configureWebView(webView, task.visible);
            webView.setWebViewClient(createClient(task));

            if (task.visible) {
                showVisibleSheet(activity, task, webView);
            } else {
                attachSilentWebView(activity, task, webView);
                task.timeoutRunnable = () -> {
                    if (!task.finished) {
                        finishTask(task, emptyResult(false, "timeout", task.lastTitle));
                    }
                };
                mainHandler.postDelayed(task.timeoutRunnable, CHECK_TIMEOUT_MS);
            }
            webView.loadUrl(task.url);
        } catch (RuntimeException error) {
            finishTask(task, emptyResult(false, "failed", ""));
        }
    }

    /** Configures shared persistent cookies and strict WebView security settings. */
    private void configureWebView(WebView webView, boolean visible) {
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadsImagesAutomatically(visible);
        settings.setBlockNetworkImage(!visible);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setSaveFormData(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
    }

    /** Attaches a 1x1 invisible WebView inside MainActivity so Chromium timers run normally. */
    private void attachSilentWebView(Activity activity, BrowserTask task, WebView webView) {
        webView.setAlpha(0f);
        webView.setVisibility(View.INVISIBLE);
        webView.setFocusable(false);
        webView.setClickable(false);
        ViewGroup root = activity.findViewById(android.R.id.content);
        if (root != null) {
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(1, 1);
            root.addView(webView, params);
        }
    }

    /** Presents a visible in-app verification Dialog with a host header, Done button, and loading indicator. */
    private void showVisibleSheet(Activity activity, BrowserTask task, WebView webView) {
        boolean dark = (activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        int bgColor = dark ? Color.rgb(22, 22, 22) : Color.rgb(245, 245, 245);
        int fgColor = dark ? Color.rgb(242, 242, 242) : Color.rgb(17, 17, 17);
        int borderColor = dark ? Color.rgb(48, 48, 48) : Color.rgb(220, 220, 220);

        Dialog dialog = new Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar);
        task.dialog = dialog;
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout container = new LinearLayout(activity);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setFitsSystemWindows(true);
        container.setBackgroundColor(bgColor);

        LinearLayout bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(bgColor);
        int padH = dp(activity, 16);
        int padV = dp(activity, 8);
        bar.setPadding(padH, padV, padH, padV);
        bar.setMinimumHeight(dp(activity, 56));

        TextView hostLabel = new TextView(activity);
        hostLabel.setText(task.host);
        hostLabel.setTextColor(fgColor);
        hostLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        hostLabel.setSingleLine(true);
        hostLabel.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams hostParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        hostParams.setMarginEnd(dp(activity, 12));
        bar.addView(hostLabel, hostParams);

        Button doneBtn = new Button(activity);
        doneBtn.setText("Done");
        doneBtn.setAllCaps(false);
        doneBtn.setTextColor(fgColor);
        doneBtn.setBackgroundColor(Color.TRANSPARENT);
        doneBtn.setMinHeight(dp(activity, 48));
        doneBtn.setMinWidth(dp(activity, 64));
        doneBtn.setPadding(dp(activity, 14), 0, dp(activity, 14), 0);
        doneBtn.setOnClickListener(v -> {
            JSObject out = emptyResult(false, "", task.lastTitle);
            out.put("ok", true);
            out.put("verified", false);
            out.put("done", true);
            out.put("cancelled", false);
            finishTask(task, out);
        });
        bar.addView(doneBtn);
        container.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        View divider = new View(activity);
        divider.setBackgroundColor(borderColor);
        container.addView(divider, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(activity, 1))));

        ProgressBar progress = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.VISIBLE);
        task.progressBar = progress;
        container.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 3)));

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (task.progressBar != null) {
                    task.progressBar.setProgress(newProgress);
                    task.progressBar.setVisibility(newProgress >= 100 ? View.INVISIBLE : View.VISIBLE);
                }
            }
        });

        container.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        dialog.setContentView(container);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        }
        dialog.setOnCancelListener(d -> {
            JSObject out = emptyResult(false, "", task.lastTitle);
            out.put("ok", false);
            out.put("verified", false);
            out.put("done", false);
            out.put("cancelled", true);
            finishTask(task, out);
        });
        dialog.show();
    }

    /** Builds the WebViewClient enforcing https/public-host boundaries, asset blocking, and page settle checks. */
    private WebViewClient createClient(BrowserTask task) {
        return new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String target = request.getUrl() != null ? request.getUrl().toString() : "";
                try {
                    validateUrlSyntax(target);
                    return false;
                } catch (IOException error) {
                    if (request.isForMainFrame() && !task.visible) {
                        mainHandler.post(() -> finishTask(task, emptyResult(false, "bad_url", task.lastTitle)));
                    }
                    return true;
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                try {
                    validateUrlSyntax(url);
                    return false;
                } catch (IOException error) {
                    if (!task.visible) {
                        mainHandler.post(() -> finishTask(task, emptyResult(false, "bad_url", task.lastTitle)));
                    }
                    return true;
                }
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String target = request.getUrl() != null ? request.getUrl().toString() : "";
                if (!request.isForMainFrame()
                    && ("about:blank".equals(target) || target.startsWith("blob:https://"))) {
                    return null;
                }
                try {
                    URI uri = validateUrlSyntax(target);
                    verifyPublicDns(uri.getHost());
                } catch (IOException error) {
                    if (request.isForMainFrame() && !task.visible) {
                        mainHandler.post(() -> finishTask(task, emptyResult(false, "bad_url", task.lastTitle)));
                    }
                    return blockedResponse(403, "Refused");
                }
                if (!task.visible && shouldBlockSilentAsset(request)) {
                    return blockedResponse(204, "Skipped");
                }
                return null;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (!"about:blank".equals(url)) {
                    task.mainFrameHttpStatus = 0;
                    task.mainFrameNetworkError = false;
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request.isForMainFrame() && errorResponse != null) {
                    task.mainFrameHttpStatus = errorResponse.getStatusCode();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    task.mainFrameNetworkError = true;
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                task.mainFrameNetworkError = true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (task.finished || "about:blank".equals(url)) return;
                if (task.visible) {
                    scheduleVisibleCheck(task, VISIBLE_SETTLE_MS);
                } else {
                    if (task.settleRunnable != null) {
                        mainHandler.removeCallbacks(task.settleRunnable);
                    }
                    task.settleRunnable = () -> runSilentExtraction(task);
                    mainHandler.postDelayed(task.settleRunnable, SETTLE_DELAY_MS);
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                mainHandler.post(() -> finishTask(task, emptyResult(false, "network", task.lastTitle)));
                return true;
            }
        };
    }

    /** Executes the injected DOM extractor once after a silent page load settles. */
    private void runSilentExtraction(BrowserTask task) {
        if (task.finished || task.webView == null) return;
        if (!isActivityInForeground()) {
            finishTask(task, emptyResult(false, "background", task.lastTitle));
            return;
        }
        String script = "(function(){try{return JSON.stringify((" + EXTRACT_FN + ")(document,window.location.href));}catch(e){return '';}})()";
        task.webView.evaluateJavascript(script, raw -> {
            if (task.finished) return;
            JSONObject extracted = parseExtractedJson(raw);
            if (extracted == null) {
                if (task.mainFrameHttpStatus == 403 || task.mainFrameHttpStatus == 503) {
                    finishTask(task, emptyResult(true, "bot_check", task.lastTitle));
                } else if (task.mainFrameNetworkError) {
                    finishTask(task, emptyResult(false, "network", task.lastTitle));
                } else {
                    finishTask(task, emptyResult(false, "extract_error", task.lastTitle));
                }
                return;
            }
            JSObject result = normaliseExtractedResult(extracted, task);
            finishTask(task, result);
        });
    }

    /** Polls the visible sheet after load/verification so chapters resolve and close the sheet automatically. */
    private void scheduleVisibleCheck(BrowserTask task, long delayMs) {
        if (task.finished) return;
        if (task.pollRunnable != null) {
            mainHandler.removeCallbacks(task.pollRunnable);
        }
        task.pollRunnable = () -> {
            if (task.finished || task.webView == null) return;
            String script = "(function(){try{return JSON.stringify((" + EXTRACT_FN + ")(document,window.location.href));}catch(e){return '';}})()";
            task.webView.evaluateJavascript(script, raw -> {
                if (task.finished) return;
                JSONObject extracted = parseExtractedJson(raw);
                if (extracted != null) {
                    task.lastTitle = extracted.optString("title", task.lastTitle);
                    JSObject normalised = normaliseExtractedResult(extracted, task);
                    boolean blocked = normalised.optBoolean("blocked", false);
                    JSONArray chapters = normalised.optJSONArray("chapters");
                    if (!blocked && chapters != null && chapters.length() > 0 && task.mainFrameHttpStatus < 400) {
                        normalised.put("ok", true);
                        normalised.put("verified", true);
                        normalised.put("done", false);
                        normalised.put("cancelled", false);
                        finishTask(task, normalised);
                        return;
                    }
                }
                scheduleVisibleCheck(task, VISIBLE_POLL_MS);
            });
        };
        mainHandler.postDelayed(task.pollRunnable, delayMs);
    }

    /** Parses the JSON string returned by WebView.evaluateJavascript. */
    private static JSONObject parseExtractedJson(String raw) {
        if (raw == null || raw.isEmpty() || "null".equals(raw)) return null;
        try {
            Object val = new JSONTokener(raw).nextValue();
            if (!(val instanceof String)) return null;
            String inner = (String) val;
            if (inner.isEmpty()) return null;
            return new JSONObject(inner);
        } catch (JSONException error) {
            return null;
        }
    }

    /** Sanitises extracted chapters and merges HTTP status rules into the final JSObject result. */
    private static JSObject normaliseExtractedResult(JSONObject extracted, BrowserTask task) {
        boolean blocked = extracted.optBoolean("blocked", false);
        String reason = extracted.optString("reason", "");
        String title = extracted.optString("title", "");
        if (title.length() > 300) title = title.substring(0, 300);
        task.lastTitle = title;

        JSArray chapters = new JSArray();
        JSONArray rawChapters = extracted.optJSONArray("chapters");
        if (!blocked && rawChapters != null) {
            for (int i = 0; i < rawChapters.length() && chapters.length() < MAX_CHAPTERS; i++) {
                JSONObject item = rawChapters.optJSONObject(i);
                if (item == null) continue;
                double chapter = item.optDouble("chapter", Double.NaN);
                if (Double.isNaN(chapter) || Double.isInfinite(chapter) || chapter < 0 || chapter > MAX_CHAPTER) {
                    continue;
                }
                String chapterUrl = item.optString("url", "");
                try {
                    chapterUrl = validateUrlSyntax(chapterUrl).toASCIIString();
                } catch (IOException error) {
                    continue;
                }
                String text = item.optString("text", "").trim();
                if (text.length() > 200) text = text.substring(0, 200);
                JSObject row = new JSObject();
                row.put("chapter", Math.round(chapter * 1000.0) / 1000.0);
                row.put("url", chapterUrl);
                row.put("text", text);
                chapters.put(row);
            }
        }

        if (blocked || task.mainFrameHttpStatus == 403 || task.mainFrameHttpStatus == 503) {
            return emptyResult(true, "bot_check", title);
        }
        if (task.mainFrameHttpStatus == 429 && chapters.length() == 0) {
            return emptyResult(true, "rate_limited", title);
        }
        if (task.mainFrameHttpStatus >= 400 && chapters.length() == 0) {
            return emptyResult(false, "http_" + task.mainFrameHttpStatus, title);
        }
        if (task.mainFrameNetworkError && chapters.length() == 0 && title.isEmpty()) {
            return emptyResult(false, "network", "");
        }

        JSObject out = new JSObject();
        out.put("blocked", false);
        out.put("reason", reason);
        out.put("title", title);
        out.put("chapters", chapters);
        return out;
    }

    /** Completes a task once, flushes cookies, tears down its WebView/Dialog, and starts the next queued task. */
    private void finishTask(BrowserTask task, JSObject result) {
        if (task.finished) return;
        task.finished = true;

        if (task.timeoutRunnable != null) mainHandler.removeCallbacks(task.timeoutRunnable);
        if (task.settleRunnable != null) mainHandler.removeCallbacks(task.settleRunnable);
        if (task.pollRunnable != null) mainHandler.removeCallbacks(task.pollRunnable);

        CookieManager.getInstance().flush();

        if (task.dialog != null && task.dialog.isShowing()) {
            try {
                task.dialog.dismiss();
            } catch (RuntimeException ignored) {
                // Dialog window may already be detached during activity teardown.
            }
        }
        if (task.webView != null) {
            WebView view = task.webView;
            task.webView = null;
            view.stopLoading();
            view.setWebChromeClient(null);
            view.setWebViewClient(new WebViewClient());
            if (view.getParent() instanceof ViewGroup) {
                ((ViewGroup) view.getParent()).removeView(view);
            }
            view.loadUrl("about:blank");
            view.destroy();
        }

        synchronized (queueLock) {
            if (activeTask == task) {
                activeTask = null;
            }
        }
        task.call.resolve(result);
        drainQueue();
    }

    /** Aborts any active or queued silent check when the app goes to the background. */
    private void abortSilentTasks(String reason) {
        BrowserTask current = currentTask();
        if (current != null && !current.visible) {
            finishTask(current, emptyResult(false, reason, current.lastTitle));
        }
        ArrayDeque<BrowserTask> kept = new ArrayDeque<>();
        ArrayDeque<BrowserTask> dropped = new ArrayDeque<>();
        synchronized (queueLock) {
            while (!queue.isEmpty()) {
                BrowserTask queued = queue.poll();
                if (queued == null) continue;
                if (queued.visible) kept.add(queued);
                else dropped.add(queued);
            }
            queue.addAll(kept);
        }
        while (!dropped.isEmpty()) {
            BrowserTask task = dropped.poll();
            if (task != null && !task.finished) {
                task.finished = true;
                task.call.resolve(emptyResult(false, reason, ""));
            }
        }
    }

    /** Returns the currently executing task safely. */
    private BrowserTask currentTask() {
        synchronized (queueLock) {
            return activeTask;
        }
    }

    /** Returns true only while the host activity is alive and in the foreground. */
    private boolean isActivityInForeground() {
        Activity activity = getActivity();
        if (destroyed || !inForeground || activity == null || activity.isFinishing() || activity.isDestroyed()) {
            return false;
        }
        if (activity instanceof LifecycleOwner) {
            return ((LifecycleOwner) activity).getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
        }
        return true;
    }

    /** Returns true for image, media, and font requests that silent chapter checks should skip. */
    private static boolean shouldBlockSilentAsset(WebResourceRequest request) {
        Map<String, String> headers = request.getRequestHeaders();
        if (headers != null) {
            String accept = headers.get("Accept");
            if (accept == null) accept = headers.get("accept");
            if (accept != null) {
                String lower = accept.toLowerCase(Locale.US);
                if (lower.startsWith("image/") || lower.startsWith("video/")
                    || lower.startsWith("audio/") || lower.contains("font/")) {
                    return true;
                }
            }
        }
        String path = request.getUrl() != null ? request.getUrl().getPath() : null;
        if (path == null) return false;
        String lowerPath = path.toLowerCase(Locale.US);
        int dot = lowerPath.lastIndexOf('.');
        if (dot >= 0) {
            String ext = lowerPath.substring(dot);
            if (BLOCKED_EXTENSIONS.contains(ext)) {
                return true;
            }
        }
        return lowerPath.contains("/wp-content/uploads/wp-manga/data/");
    }

    /** Validates that a URL is https with a public hostname syntax and no embedded credentials. */
    private static URI validateUrlSyntax(String raw) throws IOException {
        return validateUrl(raw, false);
    }

    /**
     * Same checks as validateUrlSyntax; with allowHttp the reader may also open plain http pages.
     * Also used by ReaderSheet to decide which navigations are allowed.
     */
    static URI validateUrl(String raw, boolean allowHttp) throws IOException {
        if (raw == null) throw new IOException("refused");
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) throw new IOException("refused");
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c <= 0x1f || c == 0x7f || c == '\\') throw new IOException("refused");
        }
        final URI uri;
        try {
            uri = URI.create(trimmed);
        } catch (IllegalArgumentException error) {
            throw new IOException("refused");
        }
        boolean schemeOk = "https".equalsIgnoreCase(uri.getScheme())
            || (allowHttp && "http".equalsIgnoreCase(uri.getScheme()));
        if (!schemeOk || uri.getRawUserInfo() != null) {
            throw new IOException("refused");
        }
        String host = uri.getHost();
        if (host == null) throw new IOException("refused");
        String cleanHost = host.toLowerCase(Locale.US).replaceAll("\\.+$", "");
        if (cleanHost.isEmpty() || !cleanHost.contains(".") || cleanHost.startsWith("[") || cleanHost.contains(":")) {
            throw new IOException("refused");
        }
        if (LOCAL_HOSTS.contains(cleanHost)
            || cleanHost.endsWith(".localhost")
            || cleanHost.endsWith(".local")
            || cleanHost.endsWith(".internal")
            || cleanHost.endsWith(".home.arpa")
            || cleanHost.endsWith(".lan")) {
            throw new IOException("refused");
        }
        if (cleanHost.matches("[0-9.]+")
            || cleanHost.matches("(?i)(?:\\d+|0x[0-9a-f]+|0[0-7]+)(?:\\.(?:\\d+|0x[0-9a-f]+|0[0-7]+))*")) {
            throw new IOException("refused");
        }
        return uri;
    }

    /** Resolves DNS and rejects loopback, private, link-local, multicast, and CGNAT IP addresses. */
    private static void verifyPublicDns(String host) throws IOException {
        InetAddress[] addresses = InetAddress.getAllByName(host);
        if (addresses == null || addresses.length == 0) {
            throw new IOException("refused");
        }
        for (InetAddress addr : addresses) {
            if (addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress()
                || addr.isAnyLocalAddress() || addr.isMulticastAddress()) {
                throw new IOException("refused");
            }
            byte[] bytes = addr.getAddress();
            if (bytes.length == 4 && isPrivateIpv4(bytes)) {
                throw new IOException("refused");
            }
            if (bytes.length == 16) {
                int b0 = bytes[0] & 0xFF;
                if ((b0 & 0xFE) == 0xFC) throw new IOException("refused"); // fc00::/7 unique local
                if (isIpv4MappedIpv6(bytes)) {
                    byte[] v4 = new byte[] { bytes[12], bytes[13], bytes[14], bytes[15] };
                    if (isPrivateIpv4(v4)) throw new IOException("refused");
                }
            }
        }
    }

    /** Returns true for private, loopback, CGNAT, link-local, benchmark, or reserved IPv4 addresses. */
    private static boolean isPrivateIpv4(byte[] bytes) {
        int b0 = bytes[0] & 0xFF;
        int b1 = bytes[1] & 0xFF;
        if (b0 == 0 || b0 == 10 || b0 == 127 || b0 >= 224) return true;
        if (b0 == 100 && (b1 & 0xC0) == 64) return true; // 100.64.0.0/10 CGNAT
        if (b0 == 169 && b1 == 254) return true; // link-local
        if (b0 == 172 && (b1 & 0xF0) == 16) return true; // 172.16.0.0/12
        if (b0 == 192 && b1 == 168) return true; // 192.168.0.0/16
        return b0 == 198 && (b1 == 18 || b1 == 19); // 198.18.0.0/15
    }

    /** Returns true if an IPv6 address is an IPv4-mapped ::ffff:0:0/96 address. */
    private static boolean isIpv4MappedIpv6(byte[] bytes) {
        for (int i = 0; i < 10; i++) {
            if (bytes[i] != 0) return false;
        }
        return (bytes[10] & 0xFF) == 0xFF && (bytes[11] & 0xFF) == 0xFF;
    }

    /** Builds an empty WebResourceResponse for blocked subrequests. */
    private static WebResourceResponse blockedResponse(int status, String reason) {
        return new WebResourceResponse(
            "text/plain",
            "utf-8",
            status,
            reason,
            null,
            new ByteArrayInputStream(new byte[0])
        );
    }

    /** Builds a clean empty result object with no raw HTML, cookies, or storage. */
    private static JSObject emptyResult(boolean blocked, String reason, String title) {
        JSObject out = new JSObject();
        out.put("blocked", blocked);
        out.put("reason", reason);
        out.put("title", title == null ? "" : title);
        out.put("chapters", new JSArray());
        return out;
    }

    /** Converts density-independent pixels into physical pixels. */
    private static int dp(Activity activity, int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                activity.getResources().getDisplayMetrics()
            )
        );
    }
}
