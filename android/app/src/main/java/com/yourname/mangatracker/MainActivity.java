// Hosts the WebView, Android navigation and app-owned Capacitor plugins.
package com.yourname.mangatracker;

import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowMetrics;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import com.yourname.mangatracker.plugins.*;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private boolean wantLightStatusBar = true;
    private boolean wantLightNavBar = false;
    private boolean hasEdgeToEdgeTopInset = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM;
    private volatile boolean listenerDelivered = false;
    private volatile int[] safeInsetPx = new int[] { 0, 0, 0, 0 };
    private View insetContainer;

    /** Registers the local bridges before Capacitor starts the page and sets up window insets. */
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MangaAI.class);
        registerPlugin(MangaBrowser.class);
        registerPlugin(MangaCovers.class);
        registerPlugin(MangaFiles.class);
        registerPlugin(MangaHaptics.class);
        registerPlugin(MangaIcon.class);
        registerPlugin(MangaLinks.class);
        registerPlugin(MangaLock.class);
        registerPlugin(MangaNotifications.class);
        registerPlugin(MangaPages.class);
        registerPlugin(MangaSecure.class);
        registerPlugin(MangaUpdate.class);
        registerPlugin(MangaVersion.class);
        super.onCreate(savedInstanceState);
        NotificationOpen.remember(this, getIntent());

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            return;
        }

        webView.addJavascriptInterface(new SystemBarsBridge(), "AppSystemBars");
        handleBack(webView);
        seedWindowMetricsInsetsIfNeeded();

        insetContainer = webView.getParent() instanceof View ? (View) webView.getParent() : webView;
        ViewCompat.setOnApplyWindowInsetsListener(insetContainer, (v, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets safe = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            hasEdgeToEdgeTopInset = sysBars.top > 0 || Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM;

            int imeBottom = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                imeBottom = Math.max(0, ime.bottom);
                if (v.getPaddingBottom() != imeBottom) {
                    v.setPadding(0, 0, 0, imeBottom);
                }
            }

            listenerDelivered = true;
            safeInsetPx = new int[] {
                Math.max(0, safe.top),
                Math.max(0, safe.right),
                imeBottom > 0 ? 0 : Math.max(0, safe.bottom),
                Math.max(0, safe.left)
            };

            pushSafeAreaInsets(webView);
            applySystemBarAppearance();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM && imeBottom > 0) {
                return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.NONE)
                    .build();
            }
            return windowInsets;
        });

        getBridge().addWebViewListener(new WebViewListener() {
            /** Reapplies current insets when WebView content is ready to receive them. */
            @Override
            public void onPageLoaded(WebView view) {
                if (!listenerDelivered) {
                    seedWindowMetricsInsetsIfNeeded();
                }
                pushSafeAreaInsets(view);
                applySystemBarAppearance();
            }
        });

        ViewCompat.requestApplyInsets(insetContainer);
        applySystemBarAppearance();
    }

    /**
     * Back asks the page first: window.__onAndroidBack() returns true when it closed a panel, menu or search.
     * Otherwise it goes back in the page, and at the very start it leaves the app running in the background.
     */
    private void handleBack(WebView webView) {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            /** Lets the page consume one Back action before trying WebView history or backgrounding. */
            @Override
            public void handleOnBackPressed() {
                webView.evaluateJavascript("!!(window.__onAndroidBack&&window.__onAndroidBack())", handled -> {
                    if ("true".equals(handled)) {
                        return;
                    }
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        moveTaskToBack(true);
                    }
                });
            }
        });
    }

    /** Keeps a notification Open request when the app is already running. */
    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        NotificationOpen.remember(this, intent);
    }

    /** Reapplies insets and bar styles when the app returns to the foreground. */
    @Override
    public void onResume() {
        super.onResume();
        if (!listenerDelivered) {
            seedWindowMetricsInsetsIfNeeded();
        }
        if (insetContainer != null) {
            ViewCompat.requestApplyInsets(insetContainer);
        }
        pushSafeAreaInsets(getBridge() != null ? getBridge().getWebView() : null);
        applySystemBarAppearance();
    }

    /** Rechecks the insets after changes to display, orientation or configuration. */
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (!listenerDelivered) {
            seedWindowMetricsInsetsIfNeeded();
        }
        if (insetContainer != null) {
            ViewCompat.requestApplyInsets(insetContainer);
        }
        pushSafeAreaInsets(getBridge() != null ? getBridge().getWebView() : null);
        applySystemBarAppearance();
    }

    /**
     * Populates edge-to-edge system bar + cutout insets synchronously before the first
     * ViewCompat inset pass completes, avoiding Android 15 WebView cold-start 0px races.
     */
    private void seedWindowMetricsInsetsIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            return;
        }
        try {
            WindowMetrics metrics = getWindowManager().getCurrentWindowMetrics();
            android.graphics.Insets safe = metrics.getWindowInsets().getInsets(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
            );
            safeInsetPx = new int[] {
                Math.max(0, safe.top),
                Math.max(0, safe.right),
                Math.max(0, safe.bottom),
                Math.max(0, safe.left)
            };
        } catch (RuntimeException ignored) {
            // Fall back cleanly to the upcoming OnApplyWindowInsetsListener delivery.
        }
    }

    /** Sends the last measured insets to the loaded page when its WebView is available. */
    private void pushSafeAreaInsets(WebView webView) {
        if (webView == null) {
            return;
        }
        final String json = buildSafeAreaJson();
        webView.post(() -> webView.evaluateJavascript(
            "window.__applySafeAreaInsets&&window.__applySafeAreaInsets(" + json + ");",
            null
        ));
    }

    /** Returns the current physical insets converted to CSS pixels. */
    private String buildSafeAreaJson() {
        float density = getResources().getDisplayMetrics().density;
        if (density <= 0f) {
            density = 1f;
        }
        int[] px = safeInsetPx;
        return "{\"top\":" + formatCssPx(px[0], density)
            + ",\"right\":" + formatCssPx(px[1], density)
            + ",\"bottom\":" + formatCssPx(px[2], density)
            + ",\"left\":" + formatCssPx(px[3], density) + "}";
    }

    /** Converts a nonnegative physical pixel count into a locale-independent decimal. */
    private static String formatCssPx(int px, float density) {
        if (px <= 0) {
            return "0";
        }
        double css = Math.round((px / (double) density) * 100.0) / 100.0;
        if (css == Math.rint(css)) {
            return Long.toString((long) css);
        }
        return String.format(Locale.US, "%.2f", css).replaceAll("\\.?0+$", "");
    }

    /** Applies the requested status and navigation bar appearance to the current window. */
    private void applySystemBarAppearance() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller == null) {
            return;
        }
        boolean lightStatusIcons = hasEdgeToEdgeTopInset ? wantLightStatusBar : wantLightNavBar;
        controller.setAppearanceLightStatusBars(lightStatusIcons);
        controller.setAppearanceLightNavigationBars(wantLightNavBar);
    }

    private final class SystemBarsBridge {
        /** Reads safe area insets synchronously so the page can use them before first paint. */
        @JavascriptInterface
        public String getSafeAreaInsets() {
            return buildSafeAreaJson();
        }

        /** Updates native system bar contrast with the currently used page theme. */
        @JavascriptInterface
        public void setStyle(final boolean lightStatusBar, final boolean lightNavBar) {
            runOnUiThread(() -> {
                wantLightStatusBar = lightStatusBar;
                wantLightNavBar = lightNavBar;
                applySystemBarAppearance();
            });
        }
    }
}
