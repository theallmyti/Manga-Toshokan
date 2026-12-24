// Full-screen in-app reader styled after the X app's in-app browser: the page runs edge to edge, a row of floating
// controls sits at the bottom, and a card below it shows the series being read with labelled actions.
// Every control has one job and one home: floating row = close, address (with a menu for Share and Open in phone browser),
// reload/stop; card = primary "mark as read", previous/next page, set chapter. Swiping down on an already folded card
// hides everything for full screen reading. Copy link lives in the menu. State changes are animated (translation, fades,
// morphing drawn icons) and skipped entirely when the phone's "remove animations" setting is on.
// Created by MangaBrowser.read(); reports page changes, mark taps and closing through Listener. Sends nothing anywhere
// except the optional series cover image, fetched over https when the card is shown.
package com.yourname.mangatracker.plugins;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.Interpolator;
import android.view.animation.LinearInterpolator;
import android.view.animation.OvershootInterpolator;
import android.view.animation.PathInterpolator;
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
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.Switch;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ReaderSheet {
    /** Callbacks to the plugin; all run on the main thread. */
    interface Listener {
        void onPage(String url, String title);
        void onMark(double chapter);
        void onSet(double chapter);
        void onClosed(String url, String title);
    }

    // Icons drawn by GlyphView, so no image files or fonts are needed.
    private static final int GLYPH_CLOSE = 0;
    private static final int GLYPH_DOTS = 1;
    private static final int GLYPH_REFRESH = 2; // morphs into a stop (x) while loading; spins
    private static final int GLYPH_CHEVRON = 3;
    private static final int GLYPH_PREV = 4;
    private static final int GLYPH_NEXT = 5;
    private static final int GLYPH_COPY = 6;    // morphs into a check
    private static final int GLYPH_CHECK = 7;   // drawn stroke by stroke
    private static final int GLYPH_SHARE = 8;
    private static final int GLYPH_EXTERNAL = 9;
    private static final int GLYPH_BOOK = 10;
    private static final int GLYPH_BROKEN_LINK = 11;
    private static final int GLYPH_RING = 12;   // a spinning arc
    private static final int GLYPH_MINUS = 13;
    private static final int GLYPH_PLUS = 14;
    private static final int GLYPH_SETCHAPTER = 15; // a bookmark with a "1" inside

    /** Highest chapter the Set chapter dialog accepts. */
    private static final double MAX_SET = 100000d;

    // Motion: the card slides with a decelerating path, small things spring with a light overshoot.
    private static final long CARD_MS = 320L;
    private static final long STAGGER_MS = 30L;
    private static final long CHILD_MS = 230L;
    private static final Interpolator CARD_EASE = new PathInterpolator(0.2f, 0f, 0f, 1f);
    private static final Interpolator SPRING = new OvershootInterpolator(0.8f);

    // Fallback sizes (dp) used before the dock has been measured; the real height is read from the layout afterwards.
    private static final int CONTROL_ROW_DP = 64;
    private static final int HANDLE_DP = 20;
    private static final int HEADER_DP = 72;

    /** Covers already fetched in this app session (small, newest last). */
    private static final Map<String, Bitmap> COVERS = new LinkedHashMap<>();
    private static final int COVER_CACHE_MAX = 8;
    private static final int COVER_BYTES_MAX = 3_000_000;

    /**
     * Reads the colour that is really drawn at the top of the page: walk up from the element under
     * the top edge to the first opaque background, then body/html, and only then the theme-color
     * meta (sites often leave that one white even when the page is dark).
     */
    private static final String COLOR_SCRIPT =
        "(function(){try{var op=function(c){return c&&c!=='transparent'&&!/^rgba\\(.*,\\s*0\\)$/.test(c);};"
        + "var e=document.elementFromPoint(Math.floor(innerWidth/2),2);var c='';"
        + "while(e&&!op(c)){c=getComputedStyle(e).backgroundColor;e=e.parentElement;}"
        + "if(!op(c)&&document.body){c=getComputedStyle(document.body).backgroundColor;}"
        + "if(!op(c)){c=getComputedStyle(document.documentElement).backgroundColor;}"
        + "if(!op(c)){var m=document.querySelector('meta[name=theme-color]');c=(m&&m.content)||'';}"
        + "return c||'';}catch(x){return '';}})()";

    private static final Pattern NUMBER = Pattern.compile("[0-9]*\\.?[0-9]+");

    /** One labelled card action: an icon over a caption. */
    private static final class Action {
        LinearLayout view;
        GlyphView icon;
        TextView label;
        boolean enabled = true;
    }

    private final Activity activity;
    private final Listener listener;
    private final String startUrl;
    private final String coverUrl;
    private final boolean dark;
    private final int fgColor;
    private final int subColor;
    private final int borderColor;
    private final int sheetColor;
    private final int controlFill;
    private final int controlStroke;
    private final int fallbackStatus;

    // Series being read (all optional: private series open with no details).
    private final boolean hasSeries;
    private String seriesTitle;
    private String seriesStatus;
    private double chapter;
    private double detected;
    private boolean marking = false;

    private Dialog dialog;
    private FrameLayout root;
    private View statusStrip;
    private WebView webView;
    private ProgressBar progress;
    private LinearLayout errorPane;
    private TextView errorMessage;
    private TextView retryButton;
    private GlyphView retryRing;
    private LinearLayout dock;
    private LinearLayout controlRow;
    private FrameLayout pillWrap;
    private LinearLayout pill;
    private TextView hostView;
    private GlyphView dotsButton;
    private GlyphView refreshButton;
    private SheetLayout sheet;
    private FrameLayout coverTile;
    private ImageView coverImage;
    private TextView titleView;
    private TextView subView;
    private TextView compactPill;
    private GlyphView chevron;
    private LinearLayout body;
    private FrameLayout primaryWrap;
    private TextView primary;
    private GlyphView checkGlyph;
    private Action prevAction;
    private Action nextAction;
    private Action setAction;
    private FrameLayout restorePill;
    private Dialog setDialog;
    private double pendingSet = Double.NaN;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pillFade;
    private int savedUiFlags = 0;
    private View[] staggered;
    private PopupWindow menu;
    private ValueAnimator animator;

    private boolean closed = false;
    private boolean sslFailed = false;
    private boolean loading = false;
    private boolean errorShown = false;
    private boolean errorThisLoad = false;
    private boolean retrying = false;
    /** Other links for the same series, tried in order when the first site does not answer at all. */
    private final java.util.ArrayDeque<String> fallbacks = new java.util.ArrayDeque<>();
    /** Ad blocking: the saved switch, the host of the open page (read from loader threads) and what was blocked on this page. */
    private static final String PREFS = "reader_prefs";
    private static final String PREF_BLOCK_ADS = "block_ads";
    private volatile boolean blockAds = true;
    private volatile String pageHost = "";
    private final AtomicInteger blockedCount = new AtomicInteger();
    private LinearLayout jumpBar;
    private Runnable jumpHide;
    /** True once any page in this reader finished without an error; after that failures are shown, not skipped. */
    private boolean pageLoadedOnce = false;
    /** True while the current main-frame load has failed (reset when the next load starts). */
    private boolean failedThisLoad = false;
    /** Set when a fallback link was opened, so the dead site does not stay in the back history. */
    private boolean forgetDeadPage = false;
    private boolean imeVisible = false;
    /** True while the page has the whole screen: card, row and system bars are hidden. */
    private boolean fullscreen = false;
    /** Set once the system bars were seen hidden in full screen; a later reveal (edge swipe) brings the controls back. */
    private boolean barsHiddenSeen = false;
    private String currentUrl;
    private String currentTitle = "";
    private String failingUrl = null;
    private String lastEmittedUrl = "";
    private String lastEmittedTitle = "";

    // Layout state: whether the person left the card open, whether scrolling folded it, and what is drawn right now.
    // shownC is the fold amount: 0 = card fully open, 1 = only the slim header row shows.
    private boolean userExpanded = true;
    private boolean scrollCollapsed = false;
    private float shownC = 0f;
    private float shownShrink = 0f;
    private int insetTop = 0;
    private int insetBottom = 0;
    private int imeBottom = 0;
    private int scrollAccum = 0;
    private int lastBodyHeight = 0;

    /**
     * The series being read. A null title means "no details": private series and unknown entries show only the page.
     * The cover is an https address (or empty); it is fetched on a background thread and a book icon is shown until then.
     */
    ReaderSheet(Activity activity, String startUrl, String title, String status, double chapter, double detected,
                boolean hasSeries, String cover, Listener listener) {
        this.activity = activity;
        this.startUrl = startUrl;
        this.currentUrl = startUrl;
        this.listener = listener;
        this.hasSeries = hasSeries;
        this.seriesTitle = title == null ? "" : title;
        this.seriesStatus = status == null ? "" : status;
        this.chapter = chapter;
        this.detected = detected;
        this.coverUrl = hasSeries && cover != null && cover.regionMatches(true, 0, "https://", 0, 8) ? cover : "";
        // Neutral colours that follow the phone's light/dark setting (rotation keeps the same instance).
        this.dark = (activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        this.fgColor = dark ? Color.rgb(242, 242, 242) : Color.rgb(17, 17, 17);
        this.subColor = dark ? Color.rgb(160, 160, 160) : Color.rgb(100, 100, 100);
        this.borderColor = dark ? Color.rgb(48, 48, 48) : Color.rgb(224, 224, 224);
        this.sheetColor = dark ? Color.rgb(16, 16, 16) : Color.rgb(250, 250, 250);
        // Floating controls: dark and slightly see-through in dark mode, light with a hairline in light mode.
        this.controlFill = dark ? Color.argb(0xE6, 0, 0, 0) : Color.argb(0xF0, 255, 255, 255);
        this.controlStroke = dark ? Color.argb(0x33, 255, 255, 255) : Color.argb(0x33, 0, 0, 0);
        this.fallbackStatus = dark ? Color.rgb(10, 10, 10) : Color.WHITE;
    }

    // ---------------------------------------------------------------- building the screen

    /** Builds the dialog, configures the WebView, shows everything and starts loading. */
    void show() {
        dialog = new Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar) {
            /** Back button and back gesture: go back in the page history, close when there is none. */
            @Override
            public void onBackPressed() {
                handleBack();
            }
        };
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        root = new FrameLayout(activity);
        root.setBackgroundColor(fallbackStatus);

        // Order matters: page at the back, then error layer, progress line, status strip, dock in front.
        webView = new WebView(activity);
        configureWebView(webView);
        root.addView(webView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(buildErrorPane(), new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        statusStrip = new View(activity);
        statusStrip.setBackgroundColor(fallbackStatus);
        root.addView(statusStrip, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, Gravity.TOP));

        // Thin loading line at the very top, right under the status bar.
        progress = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.INVISIBLE);
        root.addView(progress, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2), Gravity.TOP));

        dock = new LinearLayout(activity);
        dock.setOrientation(LinearLayout.VERTICAL);
        dock.addView(buildControlRow(), new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        dock.addView(buildSheet(), new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(dock, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        root.addView(buildRestorePill(), new FrameLayout.LayoutParams(
            dp(88), dp(48), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL));
        // Once the dock is measured, keep the page above its folded height and the fold distance in step with the body.
        dock.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            updatePageMargin();
            int bodyNow = bodyHeight();
            if (bodyNow != lastBodyHeight) { // text wrapped differently: keep the fold distance exact
                lastBodyHeight = bodyNow;
                if (!fullscreen) dock.setTranslationY(shownC * bodyNow);
            }
        });

        dialog.setContentView(root);
        styleWindow(dialog.getWindow());
        applyInsets(0, 0, false, 0);
        applySeriesText();
        renderSimple(0f, 0f);
        setProgressTint(fallbackStatus);
        dialog.setOnDismissListener(d -> close()); // also covers the system closing the dialog

        blockAds = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(PREF_BLOCK_ADS, true);
        AdBlock.ensureLoaded(activity); // background thread; until it finishes nothing is blocked
        webView.setWebViewClient(createClient());
        webView.setWebChromeClient(createChromeClient());
        webView.setOnScrollChangeListener((v, x, y, oldX, oldY) -> onPageScrolled(y, y - oldY));
        updateHeader(startUrl, "");
        updateNav();
        dialog.show();
        loadCover();
        webView.loadUrl(startUrl);
    }

    /** Makes the window edge to edge, tracks system bar insets and sets light/dark system bar icons. */
    private void styleWindow(Window window) {
        if (window == null) return;
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        window.setBackgroundDrawable(new ColorDrawable(fallbackStatus));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // We draw edge to edge and place the page, status strip and dock by the bars, notch and keyboard ourselves.
            window.setDecorFitsSystemWindows(false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.setNavigationBarContrastEnforced(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets keyboard = insets.getInsets(WindowInsets.Type.ime());
                root.setPadding(bars.left, 0, bars.right, 0);
                boolean barsShown = insets.isVisible(WindowInsets.Type.statusBars())
                    || insets.isVisible(WindowInsets.Type.navigationBars());
                if (fullscreen) {
                    if (!barsShown) barsHiddenSeen = true;
                    else if (barsHiddenSeen) root.post(this::exitFullscreen); // edge swipe: bring the controls back
                }
                applyInsets(bars.top, bars.bottom, insets.isVisible(WindowInsets.Type.ime()), keyboard.bottom);
                return WindowInsets.CONSUMED;
            });
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(dark ? 0 : mask, mask);
            }
        } else {
            // Older phones: the system pads the root for us and the status bar takes the page colour directly.
            root.setFitsSystemWindows(true);
            window.getDecorView().setOnSystemUiVisibilityChangeListener(visibility -> {
                if (!fullscreen) return;
                if ((visibility & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) != 0) barsHiddenSeen = true;
                else if (barsHiddenSeen) root.post(this::exitFullscreen);
            });
            window.setNavigationBarColor(sheetColor);
            if (!dark && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                View decor = window.getDecorView();
                decor.setSystemUiVisibility(decor.getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            }
        }
    }

    /**
     * Places the status strip, the page and the dock. top/bottom are system bar sizes (R and newer; older phones pass 0
     * because the root is padded by the system). While the keyboard is up the dock hides so typing in a page stays easy.
     */
    private void applyInsets(int top, int bottom, boolean ime, int imeHeight) {
        insetTop = top;
        insetBottom = bottom;
        imeVisible = ime;
        imeBottom = imeHeight;
        FrameLayout.LayoutParams strip = (FrameLayout.LayoutParams) statusStrip.getLayoutParams();
        strip.height = top;
        statusStrip.setLayoutParams(strip);
        FrameLayout.LayoutParams line = (FrameLayout.LayoutParams) progress.getLayoutParams();
        line.topMargin = top;
        progress.setLayoutParams(line);

        dock.setVisibility(ime ? View.GONE : (fullscreen ? View.INVISIBLE : View.VISIBLE));
        if (restorePill != null) {
            FrameLayout.LayoutParams pillLp = (FrameLayout.LayoutParams) restorePill.getLayoutParams();
            pillLp.bottomMargin = bottom + dp(8);
            restorePill.setLayoutParams(pillLp);
        }
        sheet.setPadding(0, 0, 0, bottom);
        updatePageMargin();
        FrameLayout.LayoutParams err = (FrameLayout.LayoutParams) errorPane.getLayoutParams();
        err.topMargin = top;
        errorPane.setLayoutParams(err);
    }

    /** The page stops above the folded dock, so its last content is never hidden beneath the floating row. */
    private void updatePageMargin() {
        if (webView == null || errorPane == null || dock == null) return;
        int folded;
        if (dock.getHeight() > 0 && body != null && body.getHeight() > 0) {
            folded = dock.getHeight() - body.getHeight();
        } else {
            folded = dp(CONTROL_ROW_DP + HANDLE_DP + HEADER_DP) + insetBottom;
        }
        int margin = imeVisible ? imeBottom : (fullscreen ? 0 : folded);
        FrameLayout.LayoutParams page = (FrameLayout.LayoutParams) webView.getLayoutParams();
        FrameLayout.LayoutParams err = (FrameLayout.LayoutParams) errorPane.getLayoutParams();
        if (page.topMargin == insetTop && page.bottomMargin == margin && err.bottomMargin == margin) return;
        page.topMargin = insetTop;
        page.bottomMargin = margin;
        webView.setLayoutParams(page);
        err.bottomMargin = margin;
        errorPane.setLayoutParams(err);
    }

    /** Keeps JavaScript, storage and cookies on, refuses popups and file access, and does not shrink pages. */
    private void configureWebView(WebView view) {
        // Cookies are shared with the checker's CookieManager, so site logins persist. Third-party cookies stay at the WebView default.
        CookieManager.getInstance().setAcceptCookie(true);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        // No extra windows: a link that wants a new window loads in this same view instead.
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setSaveFormData(false);
        settings.setUseWideViewPort(true); // honour the page's own viewport tag
        settings.setLoadWithOverviewMode(false); // never shrink pages to fit
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
    }

    /**
     * Builds the floating row: close circle, address pill with the three-dot menu inside, reload/stop circle.
     * Two 48dp circles and gaps leave the pill at least 160dp at 320dp wide; the host text ellipsizes, so the row never overflows.
     */
    private View buildControlRow() {
        controlRow = new LinearLayout(activity);
        controlRow.setOrientation(LinearLayout.HORIZONTAL);
        controlRow.setGravity(Gravity.CENTER_VERTICAL);
        controlRow.setPadding(dp(12), dp(8), dp(12), dp(8));

        GlyphView close = circleButton(GLYPH_CLOSE, "Close reader");
        close.setOnClickListener(v -> close());
        controlRow.addView(close, new LinearLayout.LayoutParams(dp(48), dp(48)));

        // The pill sits inside a wrapper so scrolling can narrow it with margins while it stays centred.
        pillWrap = new FrameLayout(activity);
        pill = new LinearLayout(activity);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setBackground(circleShape(dp(24)));
        pill.setElevation(dp(4));
        pill.setPadding(dp(18), 0, 0, 0);
        pill.setClickable(true);
        pill.setOnClickListener(v -> Toast.makeText(activity, currentUrl, Toast.LENGTH_SHORT).show());
        pressable(pill);

        hostView = new TextView(activity);
        hostView.setTextColor(subColor);
        hostView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        hostView.setSingleLine(true);
        hostView.setEllipsize(TextUtils.TruncateAt.END);
        hostView.setGravity(Gravity.CENTER_VERTICAL);
        pill.addView(hostView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));

        // Opens the menu with Share and Open in phone browser; the dots turn a quarter while it is open.
        dotsButton = new GlyphView(activity, GLYPH_DOTS, fgColor);
        dotsButton.setContentDescription("More options: share, copy link, open in phone browser, reload");
        dotsButton.setClickable(true);
        dotsButton.setFocusable(true);
        dotsButton.setOnClickListener(v -> showMenu());
        pill.addView(dotsButton, new LinearLayout.LayoutParams(dp(40), ViewGroup.LayoutParams.MATCH_PARENT));
        pillWrap.addView(pill, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(48), Gravity.CENTER_VERTICAL));
        LinearLayout.LayoutParams wrapParams = new LinearLayout.LayoutParams(0, dp(48), 1f);
        wrapParams.setMarginStart(dp(8));
        wrapParams.setMarginEnd(dp(8));
        controlRow.addView(pillWrap, wrapParams);

        // Reload when idle; while loading it turns into a stop (x) inside a spinning ring.
        refreshButton = circleButton(GLYPH_REFRESH, "Reload page");
        refreshButton.setOnClickListener(v -> reloadOrStop());
        controlRow.addView(refreshButton, new LinearLayout.LayoutParams(dp(48), dp(48)));
        return controlRow;
    }

    /** Builds the card: handle, slim header (always visible) and the body that slides away when the card folds. */
    private View buildSheet() {
        sheet = new SheetLayout(activity);
        sheet.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(sheetColor);
        float r = dp(28);
        shape.setCornerRadii(new float[] {r, r, r, r, 0, 0, 0, 0});
        shape.setStroke(dp(1), borderColor);
        sheet.setBackground(shape);
        sheet.setElevation(dp(8));

        // The handle area is a real control too: a tap folds or unfolds the card, and so does a drag.
        FrameLayout handleArea = new FrameLayout(activity);
        handleArea.setContentDescription("Show or hide the reader card");
        handleArea.setClickable(true);
        handleArea.setOnClickListener(v -> toggleCard());
        View handle = new View(activity);
        GradientDrawable handleShape = new GradientDrawable();
        handleShape.setColor(dark ? Color.rgb(90, 90, 90) : Color.rgb(200, 200, 200));
        handleShape.setCornerRadius(dp(2));
        handle.setBackground(handleShape);
        handleArea.addView(handle, new FrameLayout.LayoutParams(dp(36), dp(4), Gravity.CENTER));
        sheet.addView(handleArea, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(HANDLE_DP)));

        sheet.addView(buildHeader(), new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        sheet.addView(buildBody(), new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return sheet;
    }

    /**
     * Builds the slim header that stays when the card is folded: cover, title, status line, a small "mark" pill (only
     * visible while folded) and the chevron that shows whether the card is open.
     */
    private View buildHeader() {
        LinearLayout header = new LinearLayout(activity);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setMinimumHeight(dp(64));
        header.setPadding(dp(16), 0, dp(8), dp(8));
        header.setClickable(true);
        header.setOnClickListener(v -> toggleCard());

        // Cover: a book icon until the real cover has loaded (never a letter), then the picture fades in over it.
        coverTile = new FrameLayout(activity);
        GradientDrawable tile = new GradientDrawable();
        tile.setColor(dark ? Color.rgb(36, 36, 36) : Color.rgb(236, 236, 236));
        tile.setCornerRadius(dp(8));
        coverTile.setBackground(tile);
        coverTile.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(8));
            }
        });
        coverTile.setClipToOutline(true);
        coverTile.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        GlyphView book = new GlyphView(activity, GLYPH_BOOK, subColor);
        book.setScale(0.3f);
        coverTile.addView(book, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        coverImage = new ImageView(activity);
        coverImage.setScaleType(ImageView.ScaleType.CENTER_CROP);
        coverImage.setAlpha(0f);
        coverTile.addView(coverImage, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout.LayoutParams tileParams = new LinearLayout.LayoutParams(dp(40), dp(52));
        tileParams.setMarginEnd(dp(12));
        header.addView(coverTile, tileParams);

        LinearLayout text = new LinearLayout(activity);
        text.setOrientation(LinearLayout.VERTICAL);
        titleView = new TextView(activity);
        titleView.setTextColor(fgColor);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        titleView.setTypeface(titleView.getTypeface(), Typeface.BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        text.addView(titleView);
        subView = new TextView(activity);
        subView.setTextColor(subColor);
        subView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        subView.setSingleLine(true);
        subView.setEllipsize(TextUtils.TruncateAt.END);
        text.addView(subView);
        header.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        // Small version of the main button, shown only while the card is folded.
        compactPill = pill("", true);
        compactPill.setMinHeight(dp(36));
        compactPill.setPadding(dp(14), dp(6), dp(14), dp(6));
        compactPill.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        compactPill.setTypeface(compactPill.getTypeface(), Typeface.BOLD);
        compactPill.setSingleLine(true);
        compactPill.setOnClickListener(v -> onPrimary());
        compactPill.setVisibility(View.GONE);
        LinearLayout.LayoutParams compactParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        compactParams.setMarginStart(dp(8));
        header.addView(compactPill, compactParams);
        if (!hasSeries) compactPill.setVisibility(View.GONE);

        // The chevron points down while the card is open (tap hides it) and turns up when folded (tap shows it).
        // Small and quiet: a 20dp glyph with a 1.75dp stroke in 70% text colour, inside a 40dp touch target.
        chevron = new GlyphView(activity, GLYPH_CHEVRON, blend(fgColor, sheetColor, 0.7f));
        chevron.setScale(0.25f);
        chevron.setStrokeDp(1.75f);
        chevron.setContentDescription("Hide reader card");
        chevron.setClickable(true);
        chevron.setFocusable(true);
        chevron.setOnClickListener(v -> toggleCard());
        pressable(chevron);
        header.addView(chevron, new LinearLayout.LayoutParams(dp(40), dp(40)));
        return header;
    }

    /** Mixes two colours: amount of a over b. */
    private static int blend(int a, int b, float amount) {
        float k = 1f - amount;
        return Color.rgb(Math.round(Color.red(a) * amount + Color.red(b) * k),
            Math.round(Color.green(a) * amount + Color.green(b) * k),
            Math.round(Color.blue(a) * amount + Color.blue(b) * k));
    }

    /** Builds the body that slides out of view when folded: the main button, then the labelled actions. */
    private View buildBody() {
        body = new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(16), dp(4), dp(16), dp(8));

        if (hasSeries) {
            primaryWrap = new FrameLayout(activity);
            primary = pill("", true);
            primary.setTypeface(primary.getTypeface(), Typeface.BOLD);
            primary.setMaxLines(2);
            primary.setEllipsize(TextUtils.TruncateAt.END);
            primary.setOnClickListener(v -> onPrimary());
            primaryWrap.addView(primary, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            // Drawn over the button when a chapter was saved: a check that draws itself.
            checkGlyph = new GlyphView(activity, GLYPH_CHECK, sheetColor);
            checkGlyph.setScale(0.3f);
            checkGlyph.setVisibility(View.INVISIBLE);
            checkGlyph.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            primaryWrap.addView(checkGlyph, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
            body.addView(primaryWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }

        LinearLayout actions = new LinearLayout(activity);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        prevAction = buildAction(GLYPH_PREV, "Previous page", "Go to the previous page", this::goPrevious);
        nextAction = buildAction(GLYPH_NEXT, "Next page", "Go to the next page", this::goNext);
        setAction = hasSeries ? buildAction(GLYPH_SETCHAPTER, "Set chapter", "Set the chapter you are on", this::showSetChapterDialog) : null;
        for (Action a : hasSeries ? new Action[] {prevAction, nextAction, setAction} : new Action[] {prevAction, nextAction}) {
            actions.addView(a.view, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        }
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionParams.topMargin = hasSeries ? dp(8) : 0;
        body.addView(actions, actionParams);

        staggered = hasSeries
            ? new View[] {primaryWrap, prevAction.view, nextAction.view, setAction.view}
            : new View[] {prevAction.view, nextAction.view};
        setActionEnabled(prevAction, false, false);
        setActionEnabled(nextAction, false, false);
        return body;
    }

    /** One card action: an icon with its caption under it. The whole block is the touch target. */
    private Action buildAction(int glyph, String caption, String description, Runnable run) {
        Action a = new Action();
        a.view = new LinearLayout(activity);
        a.view.setOrientation(LinearLayout.VERTICAL);
        a.view.setGravity(Gravity.CENTER_HORIZONTAL);
        a.view.setMinimumHeight(dp(56));
        a.view.setPadding(dp(4), dp(6), dp(4), dp(6));
        a.view.setContentDescription(description);
        a.view.setClickable(true);
        a.view.setFocusable(true);
        a.view.setOnClickListener(v -> run.run());
        pressable(a.view);
        a.icon = new GlyphView(activity, glyph, fgColor);
        a.icon.setScale(0.34f);
        a.icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        a.view.addView(a.icon, new LinearLayout.LayoutParams(dp(32), dp(32)));
        a.label = new TextView(activity);
        a.label.setText(caption);
        a.label.setTextColor(subColor);
        a.label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        a.label.setGravity(Gravity.CENTER);
        a.label.setMaxLines(2);
        a.label.setEllipsize(TextUtils.TruncateAt.END);
        a.label.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        a.view.addView(a.label, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return a;
    }

    /** Dims or restores an action (a disabled one cannot be tapped); fades unless animate is false. */
    private void setActionEnabled(Action a, boolean on, boolean animate) {
        if (a == null || (a.enabled == on && animate)) return;
        a.enabled = on;
        a.view.setEnabled(on);
        float alpha = on ? 1f : 0.38f;
        if (animate && motionOn(activity)) {
            a.icon.animate().alpha(alpha).setDuration(180).start();
            a.label.animate().alpha(alpha).setDuration(180).start();
        } else {
            a.icon.setAlpha(alpha);
            a.label.setAlpha(alpha);
        }
    }

    /** Builds the error layer: a broken-link icon, the message, Retry (with a spinning ring) and Open in phone browser. */
    private View buildErrorPane() {
        errorPane = new LinearLayout(activity);
        errorPane.setOrientation(LinearLayout.VERTICAL);
        errorPane.setGravity(Gravity.CENTER);
        errorPane.setBackgroundColor(dark ? Color.rgb(22, 22, 22) : Color.rgb(250, 250, 250));
        errorPane.setPadding(dp(32), dp(24), dp(32), dp(24));
        errorPane.setVisibility(View.GONE);
        errorPane.setClickable(true); // swallow touches so the failed page below is not poked

        GlyphView icon = new GlyphView(activity, GLYPH_BROKEN_LINK, subColor);
        icon.setScale(0.3f);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        errorPane.addView(icon, new LinearLayout.LayoutParams(dp(72), dp(72)));

        errorMessage = new TextView(activity);
        errorMessage.setTextColor(fgColor);
        errorMessage.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        errorMessage.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = dp(8);
        errorPane.addView(errorMessage, messageParams);

        FrameLayout retryWrap = new FrameLayout(activity);
        retryButton = pill("Retry", true);
        retryButton.setOnClickListener(v -> retry());
        retryWrap.addView(retryButton, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        retryRing = new GlyphView(activity, GLYPH_RING, sheetColor);
        retryRing.setScale(0.3f);
        retryRing.setVisibility(View.INVISIBLE);
        retryRing.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        retryWrap.addView(retryRing, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        retryParams.topMargin = dp(24);
        errorPane.addView(retryWrap, retryParams);

        TextView external = pill("Open in phone browser", false);
        external.setOnClickListener(v -> openInPhoneBrowser());
        LinearLayout.LayoutParams externalParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        externalParams.topMargin = dp(12);
        errorPane.addView(external, externalParams);
        return errorPane;
    }

    /** A rounded text button: filled in the main colour, or outlined. */
    private TextView pill(String text, boolean filled) {
        TextView view = new TextView(activity);
        view.setText(text);
        view.setGravity(Gravity.CENTER);
        view.setMinHeight(dp(48));
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        view.setTextColor(filled ? sheetColor : fgColor);
        view.setPadding(dp(20), dp(10), dp(20), dp(10));
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(24));
        if (filled) {
            shape.setColor(fgColor);
        } else {
            shape.setColor(Color.TRANSPARENT);
            shape.setStroke(dp(1), borderColor);
        }
        view.setBackground(shape);
        view.setClickable(true);
        pressable(view);
        return view;
    }

    /** A floating round control with an icon, a content description and a 48dp touch target. */
    private GlyphView circleButton(int glyph, String description) {
        GlyphView button = new GlyphView(activity, glyph, fgColor);
        button.setContentDescription(description);
        button.setBackground(circleShape(dp(24)));
        button.setElevation(dp(4));
        button.setClickable(true);
        button.setFocusable(true);
        pressable(button);
        return button;
    }

    /** The translucent fill and hairline shared by the round controls and the address pill. */
    private GradientDrawable circleShape(int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(controlFill);
        shape.setCornerRadius(radius);
        shape.setStroke(dp(1), controlStroke);
        return shape;
    }

    /** Presses squash a view to 96% and release springs it back; the touch still reaches the click listener. */
    private void pressable(View view) {
        view.setOnTouchListener((v, event) -> {
            if (!v.isEnabled()) return false;
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                v.animate().cancel();
                v.animate().scaleX(0.96f).scaleY(0.96f).setDuration(ms(80))
                    .setInterpolator(new DecelerateInterpolator()).start();
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                v.animate().cancel();
                v.animate().scaleX(1f).scaleY(1f).setDuration(ms(260))
                    .setInterpolator(new OvershootInterpolator(2.2f)).start();
            }
            return false;
        });
    }

    // ---------------------------------------------------------------- card state and scroll behaviour

    /** The page scrolled: fold the card when reading downwards, bring it back on the way up or at the top. */
    private void onPageScrolled(int scrollY, int delta) {
        if (closed || delta == 0) return;
        if ((delta > 0) != (scrollAccum > 0)) scrollAccum = 0; // direction changed
        scrollAccum += delta;
        if (fullscreen) { // a long upward fling brings the controls back
            if (scrollAccum < -dp(420)) exitFullscreen();
            return;
        }
        if (scrollY <= dp(8)) {
            setScrollCollapsed(false);
        } else if (scrollAccum > dp(24)) {
            setScrollCollapsed(true);
        } else if (scrollAccum < -dp(16)) {
            setScrollCollapsed(false);
        }
    }

    /** Folds or unfolds the dock because of scrolling; the person's own chosen state comes back on unfold. */
    private void setScrollCollapsed(boolean value) {
        if (scrollCollapsed == value) return;
        scrollCollapsed = value;
        animateTo(value || !userExpanded, value);
    }

    /** The chevron, the handle and the header: fold the card when it is open, open it when it is folded. */
    private void toggleCard() {
        boolean folded = scrollCollapsed || !userExpanded;
        scrollCollapsed = false;
        scrollAccum = 0;
        userExpanded = folded;
        animateTo(!folded, false);
    }

    /**
     * Animates the card to folded or open (and the control row to narrow or normal) in about 320 ms: the card slides by
     * translation with a decelerating path, its buttons fade and rise one after another 30 ms apart with a light overshoot,
     * and the chevron turns. With "remove animations" on it jumps straight to the end.
     */
    private void animateTo(boolean fold, boolean narrowRow) {
        if (animator != null) animator.cancel();
        if (fullscreen) return;
        final float fromC = shownC;
        final float toC = fold ? 1f : 0f;
        final float fromS = shownShrink;
        final float toS = narrowRow ? 1f : 0f;
        if (!motionOn(activity) || root == null) {
            renderSimple(toC, toS);
            return;
        }
        final int count = staggered.length;
        final long total = CARD_MS;
        final float[] e = new float[count + 1];
        animator = ValueAnimator.ofFloat(0f, 1f);
        animator.setDuration(total);
        animator.setInterpolator(new LinearInterpolator());
        animator.addUpdateListener(a -> {
            float t = (float) a.getAnimatedValue();
            float card = CARD_EASE.getInterpolation(t);
            float fromOpen = 1f - fromC;
            float toOpen = 1f - toC;
            long now = Math.round(t * total);
            for (int i = 0; i < count; i++) {
                float local = Math.max(0f, Math.min(1f, (now - i * STAGGER_MS) / (float) CHILD_MS));
                e[i] = fromOpen + (toOpen - fromOpen) * SPRING.getInterpolation(local);
            }
            float turn = Math.max(0f, Math.min(1f, now / (float) CHILD_MS));
            e[count] = fromOpen + (toOpen - fromOpen) * SPRING.getInterpolation(turn);
            render(fromC + (toC - fromC) * card, fromS + (toS - fromS) * card, e);
        });
        animator.addListener(new AnimatorListenerAdapter() {
            private boolean cancelled = false;

            @Override
            public void onAnimationCancel(Animator a) {
                cancelled = true;
            }

            @Override
            public void onAnimationEnd(Animator a) {
                if (!cancelled) renderSimple(toC, toS);
            }
        });
        animator.start();
    }

    /** Draws a state with every part simply following the fold amount (no stagger or overshoot). */
    private void renderSimple(float c, float shrink) {
        if (staggered == null) return;
        float[] e = new float[staggered.length + 1];
        java.util.Arrays.fill(e, 1f - Math.max(0f, Math.min(1f, c)));
        render(c, shrink, e);
    }

    /**
     * Draws one frame. c is the fold amount (0 open, 1 folded) and moves the whole dock by translation, never by layout
     * height; e[i] is how open card part i looks (its fade and rise, may overshoot a little); the last entry turns the chevron.
     * shrink (0-1) narrows the address pill and folds the reload circle away while reading downwards.
     */
    private void render(float c, float shrink, float[] e) {
        if (dock == null || body == null || staggered == null || fullscreen) return;
        dock.setAlpha(1f);
        c = Math.max(0f, Math.min(1f, c));
        shownC = c;
        shownShrink = shrink;
        lastBodyHeight = bodyHeight();
        dock.setTranslationY(c * lastBodyHeight);
        for (int i = 0; i < staggered.length; i++) {
            staggered[i].setAlpha(Math.max(0f, Math.min(1f, e[i])));
            staggered[i].setTranslationY((1f - e[i]) * dp(14));
        }
        chevron.setRotation(180f * (1f - e[staggered.length]));
        boolean folded = c > 0.5f;
        chevron.setContentDescription(folded ? "Show reader card" : "Hide reader card");
        body.setImportantForAccessibility(c > 0.98f
            ? View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        if (hasSeries) {
            compactPill.setAlpha(c);
            compactPill.setTranslationX((1f - c) * dp(10));
            // GONE, not INVISIBLE: while the card is open the pill must not take the title's room.
            compactPill.setVisibility(c < 0.02f ? View.GONE : View.VISIBLE);
        }

        float keep = 1f - shrink;
        LinearLayout.LayoutParams refresh = (LinearLayout.LayoutParams) refreshButton.getLayoutParams();
        int width = Math.round(dp(48) * keep);
        int margin = Math.round(dp(8) * keep);
        if (refresh.width != width || refresh.getMarginStart() != margin) {
            refresh.width = width;
            refresh.setMarginStart(margin);
            refreshButton.setLayoutParams(refresh);
        }
        refreshButton.setAlpha(keep);
        refreshButton.setScaleX(0.6f + 0.4f * keep);
        refreshButton.setScaleY(0.6f + 0.4f * keep);
        refreshButton.setVisibility(keep <= 0.01f ? View.GONE : View.VISIBLE);
        FrameLayout.LayoutParams pillParams = (FrameLayout.LayoutParams) pill.getLayoutParams();
        int narrow = Math.round(dp(32) * shrink);
        if (pillParams.leftMargin != narrow) {
            pillParams.setMargins(narrow, 0, narrow, 0);
            pill.setLayoutParams(pillParams);
        }
    }

    /** Height of the body that slides out of view when the card folds. */
    private int bodyHeight() {
        if (body.getHeight() > 0) return body.getHeight();
        int width = root != null && root.getWidth() > 0
            ? root.getWidth() : activity.getResources().getDisplayMetrics().widthPixels;
        body.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        return body.getMeasuredHeight();
    }

    /** The card itself: catches vertical drags anywhere on it and follows the finger, then settles open or folded. */
    private final class SheetLayout extends LinearLayout {
        private final int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        private float downY;
        private float downX;
        private float startC;
        private float downRawY;
        private boolean dragging;

        SheetLayout(Context context) {
            super(context);
            setClickable(true); // owns touches on empty areas so the page below is not poked
        }

        @Override
        public boolean onInterceptTouchEvent(MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getX();
                    downY = event.getY();
                    dragging = false;
                    break;
                case MotionEvent.ACTION_MOVE:
                    float dy = event.getY() - downY;
                    if (Math.abs(dy) > slop && Math.abs(dy) > Math.abs(event.getX() - downX)) {
                        beginDrag();
                        return true;
                    }
                    break;
                default:
                    break;
            }
            return false;
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getX();
                    downY = event.getY();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    if (!dragging && Math.abs(event.getY() - downY) > slop) beginDrag();
                    if (dragging) {
                        // The card is translated, so its own coordinates move with it: use raw screen distance.
                        float c = startC + (event.getRawY() - downRawY) / Math.max(1, lastBodyHeight);
                        renderSimple(Math.max(0f, Math.min(1f, c)), 0f);
                        if (c > 1f && startC > 0.98f) { // already folded: the card follows the finger a little, then full screen
                            float extra = Math.min(dp(140), (c - 1f) * lastBodyHeight);
                            dock.setTranslationY(lastBodyHeight + extra);
                            dock.setAlpha(1f - extra / dp(260));
                        }
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    if (dragging) finishDrag(event.getRawY() - downRawY);
                    dragging = false;
                    return true;
                default:
                    return true;
            }
        }

        private void beginDrag() {
            dragging = true;
            startC = shownC;
            if (animator != null) animator.cancel();
            getParent().requestDisallowInterceptTouchEvent(true);
        }

        @Override
        public boolean dispatchTouchEvent(MotionEvent event) {
            // The card is translated while it moves, so drags are measured in screen coordinates from the first touch.
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) downRawY = event.getRawY();
            return super.dispatchTouchEvent(event);
        }

        /** Settles where the drag was heading: a pull of more than 24dp decides the direction, a smaller one the nearer end. */
        private void finishDrag(float dy) {
            if (startC > 0.98f && dy > dp(40)) { // swiped down again on a folded card
                scrollCollapsed = false;
                scrollAccum = 0;
                userExpanded = false;
                enterFullscreen();
                return;
            }
            if (startC > 0.98f && dy > 0) { // short pull on a folded card: settle back
                dock.animate().cancel();
                dock.animate().translationY(lastBodyHeight).alpha(1f).setDuration(ms(180)).start();
                return;
            }
            boolean fold = dy > dp(24) ? true : (dy < -dp(24) ? false : shownC > 0.5f);
            scrollCollapsed = false;
            scrollAccum = 0;
            userExpanded = !fold;
            animateTo(fold, false);
        }
    }

    // ---------------------------------------------------------------- series block

    /** Fills the header, the main button and its small twin from the current values. */
    private void applySeriesText() {
        if (!hasSeries) return;
        String name = seriesTitle.isEmpty() ? "This series" : seriesTitle;
        titleView.setText(name);
        String through = chapter > 0 ? "Read through ch. " + fmt(chapter) : "No chapters read yet";
        subView.setText(seriesStatus.isEmpty() ? through : through + " · " + seriesStatus);
        double target = detected > 0 ? detected : chapter + 1;
        String label = "Mark ch. " + fmt(target) + " as read";
        primary.setText(label);
        primary.setContentDescription(label);
        compactPill.setText("Mark ch. " + fmt(target));
        compactPill.setContentDescription(label);
        setMarkEnabled(true);
    }

    /** Enables or dims both mark buttons together. */
    private void setMarkEnabled(boolean on) {
        primary.setEnabled(on);
        compactPill.setEnabled(on);
        primary.setAlpha(on ? 1f : 0.6f);
        compactPill.setAlpha(on ? shownC : Math.min(shownC, 0.6f));
    }

    /** The main button: saves the detected chapter, or one more than the saved chapter. */
    private void onPrimary() {
        if (!hasSeries || marking) return;
        marking = true;
        setMarkEnabled(false);
        listener.onMark(detected > 0 ? detected : chapter + 1);
        // If the app does not confirm (save failed), allow another try.
        primary.postDelayed(() -> {
            if (closed || !marking) return;
            marking = false;
            setMarkEnabled(true);
        }, 2500L);
    }

    /** App-facing: updates the saved chapter, status and detected chapter; a higher saved chapter plays the check and folds the card. */
    void setSeries(String status, double newChapter, double newDetected) {
        if (closed || !hasSeries) return;
        boolean saved = marking && newChapter > chapter;
        boolean setSaved = !Double.isNaN(pendingSet) && newChapter == pendingSet;
        if (setSaved) pendingSet = Double.NaN;
        if (status != null && !status.isEmpty()) seriesStatus = status;
        chapter = newChapter;
        detected = newDetected;
        marking = false;
        applySeriesText();
        if (setSaved && !saved) {
            Toast.makeText(activity, "Saved ch. " + fmt(newChapter), Toast.LENGTH_SHORT).show();
        } else if (saved) {
            Toast.makeText(activity, "Marked ch. " + fmt(newChapter) + " as read", Toast.LENGTH_SHORT).show();
            playMarkedFeedback();
        }
    }

    /** Success of "mark as read": the label gives way to a check that draws itself, then the card folds away. */
    private void playMarkedFeedback() {
        if (scrollCollapsed || !userExpanded) return; // already folded: the small button just shows the new chapter
        if (!motionOn(activity)) {
            userExpanded = false;
            animateTo(true, false);
            return;
        }
        primary.animate().cancel();
        primary.animate().alpha(0f).setDuration(120).start();
        checkGlyph.setVisibility(View.VISIBLE);
        checkGlyph.setMorph(0f);
        checkGlyph.morphTo(1f);
        root.postDelayed(() -> {
            if (closed) return;
            userExpanded = false;
            animateTo(true, scrollCollapsed);
            root.postDelayed(() -> {
                if (closed) return;
                checkGlyph.setVisibility(View.INVISIBLE);
                checkGlyph.setMorph(0f);
                primary.animate().cancel();
                primary.setAlpha(marking ? 0.6f : 1f);
            }, 450L);
        }, 700L);
    }

    /** Formats a chapter number without a trailing ".0". */
    private static String fmt(double value) {
        return new BigDecimal(Double.toString(value)).stripTrailingZeros().toPlainString();
    }

    // ---------------------------------------------------------------- cover image

    /** Starts fetching the cover (or shows the cached one). The book icon stays when there is no cover or it fails. */
    private void loadCover() {
        if (coverUrl.isEmpty()) return;
        Bitmap cached;
        synchronized (COVERS) {
            cached = COVERS.get(coverUrl);
        }
        if (cached != null) {
            showCover(cached, false);
            return;
        }
        final String address = coverUrl;
        final int wantW = dp(80);
        final int wantH = dp(104);
        Thread thread = new Thread(() -> {
            Bitmap bitmap = fetchCover(address, wantW, wantH);
            if (bitmap == null) return;
            synchronized (COVERS) {
                COVERS.remove(address);
                COVERS.put(address, bitmap);
                while (COVERS.size() > COVER_CACHE_MAX) {
                    COVERS.remove(COVERS.keySet().iterator().next());
                }
            }
            activity.runOnUiThread(() -> {
                if (!closed) showCover(bitmap, true);
            });
        }, "reader-cover");
        thread.setDaemon(true);
        thread.start();
    }

    /** Puts the cover over the book icon, fading it in. */
    private void showCover(Bitmap bitmap, boolean fade) {
        coverImage.setImageBitmap(bitmap);
        coverImage.animate().cancel();
        if (fade && motionOn(activity)) coverImage.animate().alpha(1f).setDuration(220).start();
        else coverImage.setAlpha(1f);
    }

    /**
     * Downloads and decodes a cover on the calling (background) thread. https only, public hosts only, at most three
     * redirects, 6 s timeouts, at most 3 MB read and a size-capped decode. Returns null on any problem.
     */
    private static Bitmap fetchCover(String address, int wantW, int wantH) {
        try {
            String current = address;
            for (int hop = 0; hop < 4; hop++) {
                URI uri = MangaBrowser.validateUrl(current, false);
                InetAddress target = InetAddress.getByName(uri.getHost());
                if (target.isAnyLocalAddress() || target.isLoopbackAddress() || target.isLinkLocalAddress()
                    || target.isSiteLocalAddress() || target.isMulticastAddress()) {
                    return null;
                }
                HttpURLConnection connection = (HttpURLConnection) new URL(uri.toASCIIString()).openConnection();
                try {
                    connection.setInstanceFollowRedirects(false);
                    connection.setConnectTimeout(6000);
                    connection.setReadTimeout(6000);
                    connection.setRequestProperty("Accept", "image/*");
                    int code = connection.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String next = connection.getHeaderField("Location");
                        if (next == null) return null;
                        current = uri.resolve(next).toString();
                        continue;
                    }
                    if (code != 200) return null;
                    byte[] data = readCapped(connection.getInputStream(), COVER_BYTES_MAX);
                    return data == null ? null : decodeSmall(data, wantW, wantH);
                } finally {
                    connection.disconnect();
                }
            }
        } catch (Exception | OutOfMemoryError ignored) {
            // a missing cover is fine: the book icon stays
        }
        return null;
    }

    /** Reads a stream fully, or returns null when it is larger than max bytes. */
    private static byte[] readCapped(InputStream in, int max) throws IOException {
        try (InputStream stream = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = stream.read(chunk)) > 0) {
                out.write(chunk, 0, n);
                if (out.size() > max) return null;
            }
            return out.toByteArray();
        }
    }

    /** Decodes an image no bigger than needed (power-of-two subsampling); refuses absurdly large pictures. */
    private static Bitmap decodeSmall(byte[] data, int wantW, int wantH) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || (long) bounds.outWidth * bounds.outHeight > 25_000_000L) return null;
        int sample = 1;
        while (bounds.outWidth / (sample * 2) >= wantW && bounds.outHeight / (sample * 2) >= wantH) sample *= 2;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sample;
        return BitmapFactory.decodeByteArray(data, 0, data.length, options);
    }

    /** True unless the phone's "remove animations" (animator duration scale 0) setting is on. */
    private static boolean motionOn(Context context) {
        try {
            return Settings.Global.getFloat(context.getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f;
        } catch (RuntimeException error) {
            return true;
        }
    }

    /** A duration in ms that becomes 0 (instant) when animations are removed. */
    private long ms(long value) {
        return motionOn(activity) ? value : 0L;
    }

    // ---------------------------------------------------------------- web view behaviour

    /** Builds the client that allows only http(s) navigation and reports pages and failures. */
    private WebViewClient createClient() {
        return new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl() != null ? request.getUrl().toString() : "";
                if (!request.isForMainFrame()) return !allowNavigation(url) || blocksFrameNavigation(url);
                return !allowJump(url, request.hasGesture(), request.isRedirect());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                // Phones older than Android 7 give no gesture or redirect flag: treat it as a tap.
                return !allowJump(url, true, false);
            }

            /** Hides listed hosts from the page: blocked sub-resources get an empty answer, so scripts and frames from ad hosts do nothing. */
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (blockAds && request != null && !request.isForMainFrame() && request.getUrl() != null
                    && AdBlock.blocks(request.getUrl().getHost(), pageHost)) {
                    blockedCount.incrementAndGet();
                    return new WebResourceResponse("text/plain", "utf-8", 204, "No Content",
                        new java.util.HashMap<String, String>(), new java.io.ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                failedThisLoad = false;
                blockedCount.set(0);
                hideJumpBar();
                // While Retry is working the error layer stays up (with its spinning ring) until the page has really loaded.
                if (retrying) errorThisLoad = false;
                else hideError();
                setLoading(true);
                updateHeader(url, null);
                updateNav();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                updateHeader(url, null); // single-page sites change the address without a page load
                updateNav();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                setLoading(false);
                if (!failedThisLoad && url != null && url.startsWith("http")) {
                    pageLoadedOnce = true;
                    if (forgetDeadPage) {
                        forgetDeadPage = false;
                        view.clearHistory(); // "Previous page" must not lead back to the site that did not answer
                    }
                }
                if (retrying && !errorThisLoad) hideError();
                updateHeader(url, null);
                updateNav();
                emitPage();
                sampleStatusColor();
                // Pages with animated heroes settle a moment after load; sample once more.
                view.postDelayed(ReaderSheet.this::sampleStatusColor, 700L);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !sslFailed) {
                    failedThisLoad = true;
                    String failed = request.getUrl() != null ? request.getUrl().toString() : null;
                    if (tryFallback(failed)) return;
                    showError("This page could not be loaded. Check your connection and try again.",
                        request.getUrl() != null ? request.getUrl().toString() : null);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                // A site that is switched off behind Cloudflare answers 502, 504 or 520-526. Bot checks use 403/503
                // and must stay, so only "the origin is down" answers move on to the next link.
                if (!request.isForMainFrame() || response == null) return;
                int code = response.getStatusCode();
                if (code == 502 || code == 504 || (code >= 520 && code <= 526)) {
                    failedThisLoad = true;
                    tryFallback(request.getUrl() != null ? request.getUrl().toString() : null);
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel(); // never proceed past a bad certificate
                sslFailed = true;
                showError("This site's security certificate could not be verified, so the page was not opened.",
                    error != null ? error.getUrl() : null);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // The page's renderer died. The view is unusable, so close and free it; the caller can reopen.
                Toast.makeText(activity, "The page stopped working", Toast.LENGTH_SHORT).show();
                activity.runOnUiThread(ReaderSheet.this::close);
                return true;
            }
        };
    }

    /** True when a frame's address is on the block list (never for the reading sites). Counts it. */
    private boolean blocksFrameNavigation(String url) {
        if (!blockAds) return false;
        boolean blocked = AdBlock.blocks(Uri.parse(url).getHost(), pageHost);
        if (blocked) blockedCount.incrementAndGet();
        return blocked;
    }

    /**
     * Decides a main-frame navigation. Returns true to let it load. Anything that is not plain http(s) is refused as before.
     * With blocking on: listed hosts and other sites reached without a tap are refused; a tap that jumps to another site is
     * refused and offered through the "Blocked a jump" bar. Server redirects, same-site links and the reading sites go through.
     */
    private boolean allowJump(String url, boolean gesture, boolean redirect) {
        if (!allowNavigation(url)) {
            if (blockAds) blockedCount.incrementAndGet();
            return false;
        }
        if (!blockAds) return true;
        String host = Uri.parse(url.trim()).getHost();
        int verdict = AdBlock.verdict(host, pageHost, gesture, redirect);
        if (verdict == AdBlock.ALLOW) return true;
        blockedCount.incrementAndGet();
        if (verdict == AdBlock.BLOCK_ASK) showJumpBar(url, AdBlock.clean(host));
        return false;
    }

    /** Shows the dark bar "Blocked a jump to host" with Open (loads it once) and a close mark; it hides itself after 4 seconds. */
    private void showJumpBar(String url, String host) {
        if (closed || root == null) return;
        hideJumpBar();
        jumpBar = new LinearLayout(activity);
        jumpBar.setOrientation(LinearLayout.HORIZONTAL);
        jumpBar.setGravity(Gravity.CENTER_VERTICAL);
        jumpBar.setPadding(dp(16), 0, dp(4), 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(Color.argb(0xE6, 0, 0, 0));
        shape.setCornerRadius(dp(24));
        shape.setStroke(dp(1), Color.argb(0x44, 255, 255, 255));
        jumpBar.setBackground(shape);
        jumpBar.setElevation(dp(6));
        TextView text = new TextView(activity);
        text.setText("Blocked a jump to " + host);
        text.setTextColor(Color.WHITE);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        text.setSingleLine(true);
        text.setEllipsize(TextUtils.TruncateAt.END);
        jumpBar.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView open = new TextView(activity);
        open.setText("Open");
        open.setTextColor(Color.WHITE);
        open.setTypeface(Typeface.DEFAULT_BOLD);
        open.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        open.setGravity(Gravity.CENTER);
        open.setMinWidth(dp(56));
        open.setMinHeight(dp(48));
        open.setClickable(true);
        open.setContentDescription("Open " + host + " once");
        pressable(open);
        open.setOnClickListener(v -> {
            hideJumpBar();
            if (!closed && webView != null) webView.loadUrl(url); // loadUrl is the reader's own call: not judged again
        });
        jumpBar.addView(open, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        FrameLayout closeWrap = new FrameLayout(activity);
        closeWrap.setClickable(true);
        closeWrap.setContentDescription("Dismiss");
        pressable(closeWrap);
        closeWrap.setOnClickListener(v -> hideJumpBar());
        GlyphView x = new GlyphView(activity, GLYPH_CLOSE, Color.WHITE);
        x.setScale(0.3f);
        x.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        closeWrap.addView(x, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
        jumpBar.addView(closeWrap, new LinearLayout.LayoutParams(dp(48), dp(48)));
        // Sits just above the card (or above the bottom edge in full screen).
        int above = fullscreen ? insetBottom : Math.max(0, dock.getHeight() - (int) dock.getTranslationY());
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(48), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        lp.bottomMargin = above + dp(12);
        lp.leftMargin = dp(16);
        lp.rightMargin = dp(16);
        root.addView(jumpBar, lp);
        jumpBar.setAlpha(0f);
        jumpBar.animate().alpha(1f).setDuration(ms(180)).start();
        jumpHide = this::hideJumpBar;
        handler.postDelayed(jumpHide, 4000L);
    }

    /** Removes the jump bar if it is showing. */
    private void hideJumpBar() {
        if (jumpHide != null) handler.removeCallbacks(jumpHide);
        jumpHide = null;
        if (jumpBar != null && root != null) root.removeView(jumpBar);
        jumpBar = null;
    }

    /** Builds the chrome client for the loading line and page titles; popups stay disabled. */
    private WebChromeClient createChromeClient() {
        return new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                progress.setVisibility(newProgress >= 100 ? View.INVISIBLE : View.VISIBLE);
                setLoading(newProgress < 100);
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                updateHeader(null, title);
                emitPage();
            }
        };
    }

    /** The reload circle: the arrow turns into a stop (x) inside a spinning ring while loading, and back afterwards. */
    private void setLoading(boolean value) {
        if (loading == value || refreshButton == null) return;
        loading = value;
        refreshButton.morphTo(value ? 1f : 0f);
        if (value) refreshButton.startSpin();
        else refreshButton.stopSpin();
        refreshButton.setContentDescription(value ? "Stop loading" : "Reload page");
    }

    /** The reload circle: reload, or stop while loading; on the error layer it retries. */
    private void reloadOrStop() {
        if (webView == null) return;
        if (loading) {
            webView.stopLoading();
            setLoading(false);
            if (retrying) {
                retrying = false;
                stopRetryUi();
            }
        } else if (errorShown) {
            retry();
        } else {
            webView.reload();
        }
    }

    /** Previous page in this reader's history (a disabled action never gets here). */
    private void goPrevious() {
        if (webView == null || !webView.canGoBack()) return;
        hideError();
        webView.goBack();
    }

    /** Next page in this reader's history. */
    private void goNext() {
        if (webView == null || !webView.canGoForward()) return;
        hideError();
        webView.goForward();
    }

    /** Enables the previous/next actions to match what the page history can really do. */
    private void updateNav() {
        if (webView == null || prevAction == null) return;
        setActionEnabled(prevAction, webView.canGoBack(), true);
        setActionEnabled(nextAction, webView.canGoForward(), true);
    }

    /** Asks the page for its top colour and paints the status strip with it. */
    private void sampleStatusColor() {
        if (closed || webView == null) return;
        webView.evaluateJavascript(COLOR_SCRIPT, raw -> {
            if (closed) return;
            Integer color = parseCssColor(raw);
            applyStatusColor(color != null ? color : fallbackStatus);
        });
    }

    /** Parses a CSS colour ("#rgb", "#rrggbb", "rgb()", "rgba()") from a JSON string result; null when unusable or see-through. */
    static Integer parseCssColor(String raw) {
        if (raw == null) return null;
        String text = raw.trim();
        if (text.length() >= 2 && text.startsWith("\"") && text.endsWith("\"")) text = text.substring(1, text.length() - 1);
        text = text.trim().toLowerCase(Locale.US);
        try {
            if (text.startsWith("#")) {
                String hex = text.substring(1);
                if (hex.length() == 3) {
                    hex = "" + hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
                }
                if (hex.length() == 8 && !hex.endsWith("ff")) return null;
                if (hex.length() == 8) hex = hex.substring(0, 6);
                if (hex.length() != 6) return null;
                int rgb = Integer.parseInt(hex, 16);
                return Color.rgb((rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
            }
            if (text.startsWith("rgb")) {
                float[] n = new float[4];
                int count = 0;
                Matcher m = NUMBER.matcher(text);
                while (m.find() && count < 4) n[count++] = Float.parseFloat(m.group());
                if (count < 3) return null;
                if (count == 4 && n[3] < 0.95f) return null;
                return Color.rgb(clamp255(n[0]), clamp255(n[1]), clamp255(n[2]));
            }
        } catch (NumberFormatException | IndexOutOfBoundsException ignored) {
            // unreadable colour: use the fallback
        }
        return null;
    }

    private static int clamp255(float value) {
        return Math.max(0, Math.min(255, Math.round(value)));
    }

    /** Paints the area behind the status bar and picks light or dark status icons for it. */
    private void applyStatusColor(int color) {
        if (closed || dialog == null) return;
        root.setBackgroundColor(color);
        statusStrip.setBackgroundColor(color);
        setProgressTint(color);
        boolean lightBar = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) > 150;
        Window window = dialog.getWindow();
        if (window == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                controller.setSystemBarsAppearance(lightBar ? mask : 0, mask);
            }
        } else {
            window.setStatusBarColor(color);
            View decor = window.getDecorView();
            int flags = decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(lightBar
                ? flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                : flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }
    }

    /** Colours the loading line so it contrasts with whatever colour the status strip has. */
    private void setProgressTint(int stripColor) {
        boolean lightStrip = (0.299 * Color.red(stripColor) + 0.587 * Color.green(stripColor) + 0.114 * Color.blue(stripColor)) > 150;
        progress.setProgressTintList(ColorStateList.valueOf(lightStrip ? Color.rgb(17, 17, 17) : Color.WHITE));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(Color.TRANSPARENT));
    }

    /** True for plain http(s) navigation to a normal website; blocks intent:, file:, javascript:, app links and private hosts. */
    private boolean allowNavigation(String url) {
        if (url == null) return false;
        try {
            // Parsed with android.net.Uri, which tolerates the odd characters real links contain; the host is then checked strictly.
            Uri uri = Uri.parse(url.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || uri.getUserInfo() != null) return false;
            scheme = scheme.toLowerCase(Locale.US);
            if (!scheme.equals("http") && !scheme.equals("https")) return false;
            MangaBrowser.validateUrl(scheme + "://" + host + "/", true);
            return true;
        } catch (IOException | RuntimeException error) {
            return false;
        }
    }

    /** Updates the host in the pill (and the header text when there is no series); null leaves a part unchanged. */
    private void updateHeader(String url, String title) {
        if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) currentUrl = url;
        if (title != null) currentTitle = title.trim();
        pageHost = AdBlock.clean(Uri.parse(currentUrl).getHost());
        String host = "";
        try {
            host = new URI(currentUrl).getHost();
        } catch (Exception ignored) {
            // keep the old host text
        }
        if (host == null) host = "";
        if (host.startsWith("www.")) host = host.substring(4);
        hostView.setText(host);
        pill.setContentDescription("Page address " + host);
        if (!hasSeries && titleView != null) {
            titleView.setText(currentTitle.isEmpty() ? host : currentTitle);
            subView.setText(host);
        }
    }

    /** Tells the app about the current page, but only when its address or title changed. */
    private void emitPage() {
        if (closed || currentUrl == null) return;
        if (currentUrl.equals(lastEmittedUrl) && currentTitle.equals(lastEmittedTitle)) return;
        lastEmittedUrl = currentUrl;
        lastEmittedTitle = currentTitle;
        listener.onPage(currentUrl, currentTitle);
    }

    /** Shows the error layer for a failed main page (it fades in; a running Retry stops spinning). */
    /** Gives the reader the other links for this series (validated by the plugin), in the order to try them. */
    void setFallbacks(java.util.List<String> urls) {
        fallbacks.clear();
        if (urls != null) for (String u : urls) if (u != null && allowNavigation(u)) fallbacks.add(u);
    }

    /**
     * When nothing has loaded yet and the site does not answer, opens the next link on another site and says so.
     * Returns false when there is nothing else to try (the normal error pane then shows).
     */
    private boolean tryFallback(String failedUrl) {
        if (pageLoadedOnce || closed || webView == null) return false;
        String failedHost = hostOf(failedUrl != null ? failedUrl : currentUrl);
        while (!fallbacks.isEmpty()) {
            String next = fallbacks.poll();
            String nextHost = hostOf(next);
            if (nextHost.isEmpty() || nextHost.equals(failedHost)) continue;
            Toast.makeText(activity, (failedHost.isEmpty() ? "That site" : failedHost)
                + " is not answering. Opening " + nextHost + " instead.", Toast.LENGTH_LONG).show();
            hideError();
            forgetDeadPage = true;
            final String target = next;
            webView.post(() -> { if (!closed && webView != null) webView.loadUrl(target); });
            return true;
        }
        return false;
    }

    /** Lower-case host of an address, or "" when it has none. */
    private static String hostOf(String url) {
        try {
            String h = Uri.parse(url).getHost();
            return h == null ? "" : h.toLowerCase(java.util.Locale.ROOT).replaceFirst("^www\\.", "");
        } catch (Exception e) {
            return "";
        }
    }

    private void showError(String message, String url) {
        failingUrl = url != null ? url : currentUrl;
        errorMessage.setText(message);
        errorShown = true;
        errorThisLoad = true;
        retrying = false;
        stopRetryUi();
        errorPane.animate().cancel();
        if (errorPane.getVisibility() != View.VISIBLE) {
            errorPane.setAlpha(motionOn(activity) ? 0f : 1f);
            errorPane.setVisibility(View.VISIBLE);
            if (motionOn(activity)) errorPane.animate().alpha(1f).setDuration(200).start();
        } else {
            errorPane.setAlpha(1f);
        }
        progress.setVisibility(View.INVISIBLE);
        setLoading(false);
        applyStatusColor(fallbackStatus);
    }

    /** Hides the error layer (with a short fade) when a page loads or another one is opened. */
    private void hideError() {
        sslFailed = false;
        if (retrying) {
            retrying = false;
            stopRetryUi();
        }
        if (!errorShown && errorPane.getVisibility() != View.VISIBLE) return;
        errorShown = false;
        errorPane.animate().cancel();
        if (!motionOn(activity)) {
            errorPane.setVisibility(View.GONE);
            errorPane.setAlpha(1f);
            return;
        }
        errorPane.animate().alpha(0f).setDuration(180).withEndAction(() -> {
            if (errorShown) return;
            errorPane.setVisibility(View.GONE);
            errorPane.setAlpha(1f);
        }).start();
    }

    /** Puts the Retry button back to its resting look. */
    private void stopRetryUi() {
        if (retryRing == null) return;
        retryRing.stopSpin();
        retryRing.setVisibility(View.INVISIBLE);
        retryButton.setText("Retry");
        retryButton.setEnabled(true);
    }

    /** Tries the failed page again. The layer stays up with a spinning ring on Retry until the page has loaded. */
    private void retry() {
        if (retrying || webView == null) return;
        sslFailed = false;
        retrying = true;
        errorThisLoad = false;
        retryButton.setText("");
        retryButton.setEnabled(false);
        retryRing.setVisibility(View.VISIBLE);
        retryRing.startSpin();
        String target = failingUrl != null ? failingUrl : currentUrl;
        if (target != null && allowNavigation(target)) webView.loadUrl(target);
        else webView.reload();
    }

    /** Back: leave the menu or the page history first, close when there is nowhere to go back to. */
    private void handleBack() {
        if (popupOpen()) {
            menu.dismiss();
            return;
        }
        if (fullscreen) {
            exitFullscreen();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            hideError();
            webView.goBack();
        } else {
            close();
        }
    }

    // ---------------------------------------------------------------- menu and actions

    /** True while the three-dot menu is showing. */
    private boolean popupOpen() {
        return menu != null && menu.isShowing();
    }

    /** Shows the three-dot menu above the pill (the dock is at the bottom): Share and Open in phone browser. */
    private void showMenu() {
        if (popupOpen()) {
            menu.dismiss();
            return;
        }
        final LinearLayout list = new LinearLayout(activity);
        list.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(dark ? Color.rgb(36, 36, 36) : Color.WHITE);
        shape.setCornerRadius(dp(16));
        shape.setStroke(dp(1), borderColor);
        list.setBackground(shape);
        list.setPadding(0, dp(8), 0, dp(8));
        list.setMinimumWidth(dp(220));

        addMenuItem(list, GLYPH_SHARE, "Share", this::shareLink);
        addMenuItem(list, GLYPH_COPY, "Copy link", this::copyLink);
        addMenuItem(list, GLYPH_EXTERNAL, "Open in phone browser", this::openInPhoneBrowser);
        addMenuItem(list, GLYPH_REFRESH, "Reload", () -> { if (webView != null) { hideError(); webView.reload(); } });
        addAdSwitch(list);

        menu = new PopupWindow(list, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, true);
        menu.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        menu.setElevation(dp(8));
        menu.setOnDismissListener(() -> {
            dotsButton.animate().cancel();
            dotsButton.animate().rotation(0f).setDuration(ms(240)).setInterpolator(new OvershootInterpolator(1.2f)).start();
        });
        int[] anchor = new int[2];
        int[] rootLoc = new int[2];
        dotsButton.getLocationOnScreen(anchor);
        root.getLocationOnScreen(rootLoc);
        int fromBottom = rootLoc[1] + root.getHeight() - anchor[1] + dp(8);
        menu.showAtLocation(root, Gravity.BOTTOM | Gravity.END, dp(12), fromBottom);

        // The dots turn a quarter and the menu grows out of its corner.
        dotsButton.animate().cancel();
        dotsButton.animate().rotation(90f).setDuration(ms(260)).setInterpolator(new OvershootInterpolator(1.2f)).start();
        if (motionOn(activity)) {
            list.setAlpha(0f);
            list.setScaleX(0.85f);
            list.setScaleY(0.85f);
            list.post(() -> {
                list.setPivotX(list.getWidth());
                list.setPivotY(list.getHeight());
                list.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(220)
                    .setInterpolator(new OvershootInterpolator(0.8f)).start();
            });
        }
    }

    /** Adds the "Ads blocked: N" line with the "Block ads" switch (saved, on by default) to the menu; the menu stays open. */
    private void addAdSwitch(LinearLayout list) {
        View rule = new View(activity);
        rule.setBackgroundColor(borderColor);
        LinearLayout.LayoutParams ruleLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1));
        ruleLp.topMargin = dp(4);
        ruleLp.bottomMargin = dp(4);
        list.addView(rule, ruleLp);
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(56));
        row.setPadding(dp(20), dp(4), dp(16), dp(4));
        LinearLayout labels = new LinearLayout(activity);
        labels.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(activity);
        title.setText("Block ads");
        title.setTextColor(fgColor);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        TextView count = new TextView(activity);
        count.setText("Ads blocked: " + blockedCount.get());
        count.setTextColor(subColor);
        count.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        labels.addView(title);
        labels.addView(count);
        row.addView(labels, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Switch toggle = new Switch(activity);
        toggle.setChecked(blockAds);
        toggle.setContentDescription("Block ads");
        int on = dark ? Color.rgb(242, 242, 242) : Color.rgb(17, 17, 17);
        toggle.setThumbTintList(ColorStateList.valueOf(on));
        toggle.setTrackTintList(ColorStateList.valueOf(dark ? Color.rgb(90, 90, 90) : Color.rgb(170, 170, 170)));
        toggle.setOnCheckedChangeListener((b, checked) -> {
            blockAds = checked;
            activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(PREF_BLOCK_ADS, checked).apply();
        });
        row.addView(toggle, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        row.setOnClickListener(v -> toggle.toggle());
        list.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    /** Adds one tappable row (icon and label) to the menu. */
    private void addMenuItem(LinearLayout list, int glyph, String label, Runnable action) {
        LinearLayout item = new LinearLayout(activity);
        item.setOrientation(LinearLayout.HORIZONTAL);
        item.setGravity(Gravity.CENTER_VERTICAL);
        item.setMinimumHeight(dp(48));
        item.setPadding(dp(12), dp(4), dp(20), dp(4));
        item.setClickable(true);
        item.setContentDescription(label);
        pressable(item);
        item.setOnClickListener(v -> {
            if (menu != null) menu.dismiss();
            action.run();
        });
        GlyphView icon = new GlyphView(activity, glyph, fgColor);
        icon.setScale(0.34f);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        item.addView(icon, new LinearLayout.LayoutParams(dp(36), dp(36)));
        TextView text = new TextView(activity);
        text.setText(label);
        text.setTextColor(fgColor);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        textParams.setMarginStart(dp(8));
        item.addView(text, textParams);
        list.addView(item, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    /** The one place a page is handed to another app, and only because the user tapped it. */
    private void openInPhoneBrowser() {
        String url = failingUrl != null && errorShown ? failingUrl : currentUrl;
        if (url == null || !allowNavigation(url)) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            activity.startActivity(intent);
        } catch (ActivityNotFoundException error) {
            Toast.makeText(activity, "No app could open this link", Toast.LENGTH_SHORT).show();
        }
    }

    /** Copies the current page address (from the menu) and says so with a toast. */
    private void copyLink() {
        ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard == null || currentUrl == null) return;
        clipboard.setPrimaryClip(ClipData.newPlainText("Link", currentUrl));
        Toast.makeText(activity, "Link copied", Toast.LENGTH_SHORT).show();
    }

    /** Opens the system share sheet with the current page address. */
    private void shareLink() {
        if (currentUrl == null) return;
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, currentUrl);
        try {
            activity.startActivity(Intent.createChooser(send, null));
        } catch (ActivityNotFoundException error) {
            Toast.makeText(activity, "Nothing can share this link", Toast.LENGTH_SHORT).show();
        }
    }

    // ---------------------------------------------------------------- full screen

    /** Slides the card and row away, hides the system bars and shows the small way back. Only used from the folded card. */
    private void enterFullscreen() {
        if (fullscreen || closed || root == null) return;
        fullscreen = true;
        barsHiddenSeen = false;
        if (animator != null) animator.cancel();
        hideBars();
        dock.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        updatePageMargin();
        float away = dock.getHeight() + dp(16);
        dock.animate().cancel();
        if (!motionOn(activity)) {
            dock.setTranslationY(away);
            dock.setAlpha(0f);
            dock.setVisibility(View.INVISIBLE);
        } else {
            dock.animate().translationY(away).alpha(0f).setDuration(280).setInterpolator(CARD_EASE)
                .withEndAction(() -> { if (fullscreen) dock.setVisibility(View.INVISIBLE); }).start();
        }
        showRestorePill();
    }

    /** Brings the row and the (folded) card back and shows the system bars again. */
    private void exitFullscreen() {
        if (!fullscreen || closed) return;
        fullscreen = false;
        scrollAccum = 0;
        showBars();
        dock.setVisibility(imeVisible ? View.GONE : View.VISIBLE);
        dock.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        updatePageMargin();
        float rest = shownC * lastBodyHeight;
        dock.animate().cancel();
        if (!motionOn(activity)) {
            dock.setTranslationY(rest);
            dock.setAlpha(1f);
        } else {
            dock.animate().translationY(rest).alpha(1f).setDuration(280).setInterpolator(CARD_EASE).start();
        }
        hideRestorePill();
    }

    /** Hides status and navigation bars; a swipe from an edge shows them for a moment (and counts as "bring controls back"). */
    private void hideBars() {
        Window window = dialog != null ? dialog.getWindow() : null;
        if (window == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            View decor = window.getDecorView();
            savedUiFlags = decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(savedUiFlags | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    /** Shows the system bars again. */
    private void showBars() {
        Window window = dialog != null ? dialog.getWindow() : null;
        if (window == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) controller.show(WindowInsets.Type.systemBars());
        } else {
            View decor = window.getDecorView();
            int hidden = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
            decor.setSystemUiVisibility(decor.getSystemUiVisibility() & ~hidden);
        }
    }

    /** The small translucent way back: a pill with an up chevron at the bottom centre. */
    private View buildRestorePill() {
        restorePill = new FrameLayout(activity);
        restorePill.setContentDescription("Show reader controls");
        restorePill.setClickable(true);
        restorePill.setFocusable(true);
        restorePill.setOnClickListener(v -> exitFullscreen());
        restorePill.setVisibility(View.GONE);
        GlyphView face = new GlyphView(activity, GLYPH_CHEVRON, Color.WHITE);
        face.setScale(0.2f);
        face.setStrokeDp(1.75f);
        face.setRotation(180f);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(Color.argb(0xB8, 0, 0, 0));
        shape.setCornerRadius(dp(16));
        shape.setStroke(dp(1), Color.argb(0x44, 255, 255, 255));
        face.setBackground(shape);
        face.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        restorePill.addView(face, new FrameLayout.LayoutParams(dp(64), dp(32), Gravity.CENTER));
        pressable(restorePill);
        return restorePill;
    }

    /** Fades the pill in for 2.5 s, then leaves it at 25% so it is never gone completely. */
    private void showRestorePill() {
        if (restorePill == null) return;
        if (pillFade != null) handler.removeCallbacks(pillFade);
        restorePill.animate().cancel();
        restorePill.setVisibility(View.VISIBLE);
        if (motionOn(activity)) {
            restorePill.setAlpha(0f);
            restorePill.animate().alpha(1f).setStartDelay(180).setDuration(220).start();
        } else {
            restorePill.setAlpha(1f);
        }
        pillFade = () -> {
            if (!fullscreen || closed) return;
            restorePill.animate().cancel();
            restorePill.animate().alpha(0.25f).setStartDelay(0).setDuration(ms(400)).start();
        };
        handler.postDelayed(pillFade, 2500L);
    }

    /** Fades the pill out and removes it from the layout. */
    private void hideRestorePill() {
        if (restorePill == null) return;
        if (pillFade != null) handler.removeCallbacks(pillFade);
        restorePill.animate().cancel();
        restorePill.animate().alpha(0f).setStartDelay(0).setDuration(ms(180))
            .withEndAction(() -> { if (!fullscreen) restorePill.setVisibility(View.GONE); }).start();
    }

    // ---------------------------------------------------------------- set chapter dialog

    /** Parses the typed chapter; NaN when it is empty, not a number or outside 0..MAX_SET. */
    private static double parseChapter(CharSequence text) {
        try {
            double value = Double.parseDouble(text.toString().trim());
            return Double.isNaN(value) || Double.isInfinite(value) || value < 0 || value > MAX_SET ? Double.NaN : value;
        } catch (NumberFormatException error) {
            return Double.NaN;
        }
    }

    /** A round outlined - or + button; a tap steps by one and holding repeats. */
    private GlyphView stepButton(int glyph, String description, EditText field, int direction) {
        GlyphView button = new GlyphView(activity, glyph, fgColor);
        button.setScale(0.3f);
        button.setContentDescription(description);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(Color.TRANSPARENT);
        shape.setCornerRadius(dp(24));
        shape.setStroke(dp(1), borderColor);
        button.setBackground(shape);
        button.setClickable(true);
        button.setFocusable(true);
        final Runnable[] repeat = new Runnable[1];
        Runnable step = () -> {
            double now = parseChapter(field.getText());
            if (Double.isNaN(now)) now = 0;
            double next = Math.max(0, Math.min(MAX_SET, Math.floor(now) + (now == Math.floor(now) ? direction : (direction > 0 ? 1 : 0))));
            field.setText(fmt(next));
            field.setSelection(field.getText().length());
            field.setError(null);
        };
        repeat[0] = () -> {
            step.run();
            handler.postDelayed(repeat[0], 90L);
        };
        button.setOnTouchListener((v, event) -> {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                v.animate().cancel();
                v.animate().scaleX(0.92f).scaleY(0.92f).setDuration(ms(80)).start();
                step.run();
                handler.postDelayed(repeat[0], 420L);
                return true;
            }
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                handler.removeCallbacks(repeat[0]);
                v.animate().cancel();
                v.animate().scaleX(1f).scaleY(1f).setDuration(ms(240)).setInterpolator(new OvershootInterpolator(2.2f)).start();
                if (action == MotionEvent.ACTION_UP) v.performClick();
                return true;
            }
            return true;
        });
        return button;
    }

    /** "Which chapter are you on?": a dark rounded dialog with a big number, - and +, Save and Cancel. */
    private void showSetChapterDialog() {
        if (!hasSeries || closed || (setDialog != null && setDialog.isShowing())) return;
        double start = detected > 0 ? detected : chapter + 1;
        start = Math.max(0, Math.min(MAX_SET, start));

        final Dialog d = new Dialog(activity);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(24), dp(24), dp(24), dp(20));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(sheetColor);
        shape.setCornerRadius(dp(20));
        shape.setStroke(dp(1), borderColor);
        card.setBackground(shape);

        TextView title = new TextView(activity);
        title.setText("Which chapter are you on?");
        title.setTextColor(fgColor);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setTypeface(title.getTypeface(), Typeface.BOLD);
        card.addView(title);
        TextView hint = new TextView(activity);
        hint.setText(chapter > 0 ? "Saved: read through ch. " + fmt(chapter) : "Nothing saved yet");
        hint.setTextColor(subColor);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        card.addView(hint);

        final EditText field = new EditText(activity);
        field.setText(fmt(start));
        field.setTextColor(fgColor);
        field.setTextSize(TypedValue.COMPLEX_UNIT_SP, 32);
        field.setTypeface(field.getTypeface(), Typeface.BOLD);
        field.setGravity(Gravity.CENTER);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        field.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
        field.setSelectAllOnFocus(true);
        field.setContentDescription("Chapter number");
        GradientDrawable fieldShape = new GradientDrawable();
        fieldShape.setColor(dark ? Color.rgb(30, 30, 30) : Color.rgb(238, 238, 238));
        fieldShape.setCornerRadius(dp(14));
        field.setBackground(fieldShape);
        field.setMinHeight(dp(64));

        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowParams.topMargin = dp(20);
        row.addView(stepButton(GLYPH_MINUS, "One chapter less", field, -1), new LinearLayout.LayoutParams(dp(48), dp(48)));
        LinearLayout.LayoutParams fieldParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        fieldParams.setMarginStart(dp(12));
        fieldParams.setMarginEnd(dp(12));
        row.addView(field, fieldParams);
        row.addView(stepButton(GLYPH_PLUS, "One chapter more", field, 1), new LinearLayout.LayoutParams(dp(48), dp(48)));
        card.addView(row, rowParams);

        LinearLayout buttons = new LinearLayout(activity);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        TextView cancel = pill("Cancel", false);
        TextView save = pill("Save", true);
        save.setTypeface(save.getTypeface(), Typeface.BOLD);
        LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        cancelParams.setMarginEnd(dp(8));
        buttons.addView(cancel, cancelParams);
        LinearLayout.LayoutParams saveParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        saveParams.setMarginStart(dp(8));
        buttons.addView(save, saveParams);
        LinearLayout.LayoutParams buttonsParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        buttonsParams.topMargin = dp(20);
        card.addView(buttons, buttonsParams);

        Runnable submit = () -> {
            double value = parseChapter(field.getText());
            if (Double.isNaN(value)) {
                field.setError("Type a chapter number, such as 12.");
                return;
            }
            pendingSet = value;
            handler.postDelayed(() -> { if (pendingSet == value) pendingSet = Double.NaN; }, 4000L);
            d.dismiss();
            listener.onSet(value);
        };
        save.setOnClickListener(v -> submit.run());
        cancel.setOnClickListener(v -> d.dismiss());
        field.setOnEditorActionListener((v, actionId, event) -> {
            submit.run();
            return true;
        });

        d.setContentView(card);
        d.setOnDismissListener(x -> { if (setDialog == d) setDialog = null; });
        Window window = d.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            int width = Math.min(activity.getResources().getDisplayMetrics().widthPixels - dp(32), dp(360));
            window.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        setDialog = d;
        d.show();
        if (motionOn(activity)) {
            card.setAlpha(0f);
            card.setScaleX(0.92f);
            card.setScaleY(0.92f);
            card.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(240).setInterpolator(new OvershootInterpolator(0.8f)).start();
        }
        field.requestFocus();
    }

    // ---------------------------------------------------------------- lifecycle

    /** Pauses the page and saves cookies when the app goes to the background. */
    void pause() {
        if (closed || webView == null) return;
        CookieManager.getInstance().flush();
        webView.onPause();
    }

    /** Resumes the page when the app returns. */
    void resume() {
        if (closed || webView == null) return;
        webView.onResume();
    }

    /** Closes the reader and frees the WebView completely so its memory returns. Safe to call twice. */
    void close() {
        if (closed) return;
        closed = true;
        if (animator != null) animator.cancel();
        if (setDialog != null && setDialog.isShowing()) setDialog.dismiss();
        if (fullscreen) { // leaving always gives the system bars back
            fullscreen = false;
            showBars();
        }
        if (pillFade != null) handler.removeCallbacks(pillFade);
        hideJumpBar();
        if (menu != null && menu.isShowing()) menu.dismiss();
        CookieManager.getInstance().flush();
        String url = currentUrl;
        String title = currentTitle;
        if (dialog != null) {
            dialog.setOnDismissListener(null);
            if (dialog.isShowing()) {
                try {
                    dialog.dismiss();
                } catch (RuntimeException ignored) {
                    // The window may already be detached while the activity shuts down.
                }
            }
        }
        if (webView != null) {
            WebView view = webView;
            webView = null;
            view.setOnScrollChangeListener(null);
            view.stopLoading();
            view.onPause(); // stops media and timers of this page
            view.setWebChromeClient(null);
            view.setWebViewClient(new WebViewClient());
            if (view.getParent() instanceof ViewGroup) {
                ((ViewGroup) view.getParent()).removeView(view);
            }
            view.loadUrl("about:blank");
            view.clearHistory();
            view.removeAllViews();
            view.destroy();
        }
        listener.onClosed(url, title);
    }

    /** Converts density-independent pixels into physical pixels. */
    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, activity.getResources().getDisplayMetrics()));
    }

    /**
     * A tiny drawn icon. Besides a fixed shape it can morph (reload into stop, copy into check, a check that draws
     * itself) and spin; all of it is plain Canvas drawing, so no image files are needed.
     */
    private static final class GlyphView extends View {
        private final int kind;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF rect = new RectF();
        private final Path path = new Path();
        private final Path segment = new Path();
        private final PathMeasure measure = new PathMeasure();
        private float strokePx = 0f; // 0 = proportional to the icon size
        private float frac = 0.24f;  // half the icon's size as a fraction of the view's smaller side
        private float morph = 0f;    // 0 = base shape, 1 = morphed shape (may overshoot a little while springing)
        private float spin = 0f;     // degrees
        private ValueAnimator morphAnim;
        private ValueAnimator spinAnim;

        GlyphView(Context context, int kind, int color) {
            super(context);
            this.kind = kind;
            paint.setColor(color);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
        }

        /** Fixes the stroke width in dp (otherwise it follows the icon size). */
        void setStrokeDp(float dp) {
            strokePx = dp * getResources().getDisplayMetrics().density;
            invalidate();
        }

        /** Sets the icon size relative to the view (default 0.24). */
        void setScale(float value) {
            frac = value;
            invalidate();
        }

        void setMorph(float value) {
            if (morphAnim != null) morphAnim.cancel();
            morph = value;
            invalidate();
        }

        /** Springs the morph to a target (instantly when animations are removed). */
        void morphTo(float target) {
            if (morphAnim != null) morphAnim.cancel();
            if (!motionOn(getContext())) {
                morph = target;
                invalidate();
                return;
            }
            morphAnim = ValueAnimator.ofFloat(morph, target);
            morphAnim.setDuration(260);
            morphAnim.setInterpolator(new OvershootInterpolator(0.8f));
            morphAnim.addUpdateListener(a -> {
                morph = (float) a.getAnimatedValue();
                invalidate();
            });
            morphAnim.start();
        }

        /** Spins the ring part continuously (stays still when animations are removed). */
        void startSpin() {
            if (spinAnim != null) spinAnim.cancel();
            if (!motionOn(getContext())) {
                spin = 0f;
                invalidate();
                return;
            }
            final float from = spin % 360f;
            spinAnim = ValueAnimator.ofFloat(from, from + 360f);
            spinAnim.setDuration(900);
            spinAnim.setInterpolator(new LinearInterpolator());
            spinAnim.setRepeatCount(ValueAnimator.INFINITE);
            spinAnim.addUpdateListener(a -> {
                spin = (float) a.getAnimatedValue() % 360f;
                invalidate();
            });
            spinAnim.start();
        }

        /** Stops spinning by easing round to the resting angle instead of snapping. */
        void stopSpin() {
            if (spinAnim != null) spinAnim.cancel();
            spinAnim = null;
            final float from = spin % 360f;
            if (from == 0f) return;
            if (!motionOn(getContext())) {
                spin = 0f;
                invalidate();
                return;
            }
            spinAnim = ValueAnimator.ofFloat(from, 360f);
            spinAnim.setDuration(240);
            spinAnim.setInterpolator(new DecelerateInterpolator());
            spinAnim.addUpdateListener(a -> {
                spin = (float) a.getAnimatedValue() % 360f;
                invalidate();
            });
            spinAnim.start();
        }

        @Override
        protected void onDetachedFromWindow() {
            super.onDetachedFromWindow();
            if (morphAnim != null) morphAnim.cancel();
            if (spinAnim != null) spinAnim.cancel();
        }

        /** Draws a check mark, revealing it from its start up to the given progress (0-1). */
        private void drawCheck(Canvas canvas, float cx, float cy, float g, float progress) {
            if (progress <= 0f) return;
            path.reset();
            path.moveTo(cx - g * 0.75f, cy + g * 0.05f);
            path.lineTo(cx - g * 0.2f, cy + g * 0.6f);
            path.lineTo(cx + g * 0.8f, cy - g * 0.55f);
            measure.setPath(path, false);
            segment.reset();
            measure.getSegment(0f, measure.getLength() * Math.min(1f, progress), segment, true);
            canvas.drawPath(segment, paint);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float g = Math.min(getWidth(), getHeight()) * frac; // half the icon's size
            float m = Math.max(0f, Math.min(1f, morph));
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(strokePx > 0f ? strokePx : Math.max(2f, g * 0.2f));
            paint.setAlpha(255);
            switch (kind) {
                case GLYPH_CLOSE:
                    canvas.drawLine(cx - g * 0.72f, cy - g * 0.72f, cx + g * 0.72f, cy + g * 0.72f, paint);
                    canvas.drawLine(cx - g * 0.72f, cy + g * 0.72f, cx + g * 0.72f, cy - g * 0.72f, paint);
                    break;
                case GLYPH_DOTS:
                    paint.setStyle(Paint.Style.FILL);
                    for (int i = -1; i <= 1; i++) canvas.drawCircle(cx, cy + i * g * 0.62f, g * 0.17f, paint);
                    break;
                case GLYPH_CHEVRON:
                    path.reset();
                    path.moveTo(cx - g * 0.75f, cy - g * 0.3f);
                    path.lineTo(cx, cy + g * 0.4f);
                    path.lineTo(cx + g * 0.75f, cy - g * 0.3f);
                    canvas.drawPath(path, paint);
                    break;
                case GLYPH_PREV:
                case GLYPH_NEXT: {
                    float dir = kind == GLYPH_PREV ? -1f : 1f; // arrow points left for previous, right for next
                    float tail = cx - dir * g * 0.8f;
                    float tip = cx + dir * g * 0.8f;
                    canvas.drawLine(tail, cy, tip, cy, paint);
                    canvas.drawLine(tip, cy, tip - dir * g * 0.7f, cy - g * 0.7f, paint);
                    canvas.drawLine(tip, cy, tip - dir * g * 0.7f, cy + g * 0.7f, paint);
                    break;
                }
                case GLYPH_REFRESH: {
                    // A ring with an arrowhead; as m goes to 1 the head fades, the ring shortens to a spinner arc and a
                    // stop (x) grows in the middle. Only the ring turns (spin), the x stays upright.
                    float r = g * 0.85f;
                    float start = 40f;
                    float sweep = 270f - 120f * morph;
                    canvas.save();
                    canvas.rotate(spin, cx, cy);
                    rect.set(cx - r, cy - r, cx + r, cy + r);
                    canvas.drawArc(rect, start, sweep, false, paint);
                    float head = 1f - m;
                    if (head > 0.02f) {
                        double end = Math.toRadians(start + sweep);
                        float px = cx + r * (float) Math.cos(end);
                        float py = cy + r * (float) Math.sin(end);
                        float tx = (float) -Math.sin(end); // clockwise direction of travel at the end
                        float ty = (float) Math.cos(end);
                        float nx = -ty;
                        float ny = tx;
                        float s = g * 0.5f * head;
                        path.reset();
                        path.moveTo(px + tx * s * 1.1f, py + ty * s * 1.1f);
                        path.lineTo(px + nx * s, py + ny * s);
                        path.lineTo(px - nx * s, py - ny * s);
                        path.close();
                        paint.setStyle(Paint.Style.FILL);
                        canvas.drawPath(path, paint);
                        paint.setStyle(Paint.Style.STROKE);
                    }
                    canvas.restore();
                    if (m > 0.02f) {
                        float x = g * 0.42f * m;
                        paint.setAlpha(Math.round(255 * m));
                        canvas.drawLine(cx - x, cy - x, cx + x, cy + x, paint);
                        canvas.drawLine(cx - x, cy + x, cx + x, cy - x, paint);
                        paint.setAlpha(255);
                    }
                    break;
                }
                case GLYPH_RING: {
                    float r = g * 0.85f;
                    rect.set(cx - r, cy - r, cx + r, cy + r);
                    paint.setAlpha(60);
                    canvas.drawArc(rect, 0f, 360f, false, paint);
                    paint.setAlpha(255);
                    canvas.drawArc(rect, spin, 110f, false, paint);
                    break;
                }
                case GLYPH_COPY: {
                    // Two overlapping pages that shrink and fade as a check draws itself in their place.
                    float scale = 1f - 0.25f * m;
                    canvas.save();
                    canvas.scale(scale, scale, cx, cy);
                    paint.setAlpha(Math.round(255 * (1f - m)));
                    rect.set(cx - g * 0.2f, cy - g * 0.2f, cx + g * 0.8f, cy + g * 0.8f);
                    canvas.drawRoundRect(rect, g * 0.18f, g * 0.18f, paint);
                    path.reset();
                    path.moveTo(cx - g * 0.45f, cy + g * 0.5f);
                    path.lineTo(cx - g * 0.8f, cy + g * 0.5f);
                    path.lineTo(cx - g * 0.8f, cy - g * 0.8f);
                    path.lineTo(cx + g * 0.5f, cy - g * 0.8f);
                    path.lineTo(cx + g * 0.5f, cy - g * 0.45f);
                    canvas.drawPath(path, paint);
                    canvas.restore();
                    paint.setAlpha(255);
                    drawCheck(canvas, cx, cy, g, (m - 0.35f) / 0.65f);
                    break;
                }
                case GLYPH_CHECK:
                    drawCheck(canvas, cx, cy, g, m);
                    break;
                case GLYPH_MINUS:
                    canvas.drawLine(cx - g * 0.8f, cy, cx + g * 0.8f, cy, paint);
                    break;
                case GLYPH_PLUS:
                    canvas.drawLine(cx - g * 0.8f, cy, cx + g * 0.8f, cy, paint);
                    canvas.drawLine(cx, cy - g * 0.8f, cx, cy + g * 0.8f, paint);
                    break;
                case GLYPH_SETCHAPTER: {
                    // A bookmark ribbon with a small "1" inside it: "this is where I am".
                    float l = cx - g * 0.62f;
                    float r = cx + g * 0.62f;
                    float t = cy - g * 0.88f;
                    float b = cy + g * 0.88f;
                    path.reset();
                    path.moveTo(l, t);
                    path.lineTo(r, t);
                    path.lineTo(r, b);
                    path.lineTo(cx, cy + g * 0.42f);
                    path.lineTo(l, b);
                    path.close();
                    canvas.drawPath(path, paint);
                    canvas.drawLine(cx + g * 0.06f, cy - g * 0.5f, cx + g * 0.06f, cy + g * 0.06f, paint);
                    canvas.drawLine(cx + g * 0.06f, cy - g * 0.5f, cx - g * 0.2f, cy - g * 0.3f, paint);
                    break;
                }
                case GLYPH_SHARE: {
                    float lx = cx - g * 0.65f;
                    float rx = cx + g * 0.6f;
                    float ty = cy - g * 0.65f;
                    float by = cy + g * 0.65f;
                    canvas.drawLine(lx, cy, rx, ty, paint);
                    canvas.drawLine(lx, cy, rx, by, paint);
                    paint.setStyle(Paint.Style.FILL);
                    canvas.drawCircle(lx, cy, g * 0.24f, paint);
                    canvas.drawCircle(rx, ty, g * 0.24f, paint);
                    canvas.drawCircle(rx, by, g * 0.24f, paint);
                    break;
                }
                case GLYPH_BOOK:
                    rect.set(cx - g * 0.62f, cy - g * 0.85f, cx + g * 0.62f, cy + g * 0.85f);
                    canvas.drawRoundRect(rect, g * 0.18f, g * 0.18f, paint);
                    canvas.drawLine(cx - g * 0.3f, cy - g * 0.85f, cx - g * 0.3f, cy + g * 0.85f, paint); // spine
                    canvas.drawLine(cx - g * 0.02f, cy - g * 0.35f, cx + g * 0.34f, cy - g * 0.35f, paint);
                    canvas.drawLine(cx - g * 0.02f, cy + g * 0.0f, cx + g * 0.34f, cy + g * 0.0f, paint);
                    break;
                case GLYPH_BROKEN_LINK: {
                    // Two chain links pulled apart, with small sparks at the break.
                    float h = g * 0.42f;
                    canvas.save();
                    canvas.rotate(-45f, cx, cy);
                    rect.set(cx - g * 1.25f, cy - h, cx - g * 0.2f, cy + h);
                    canvas.drawRoundRect(rect, h, h, paint);
                    rect.set(cx + g * 0.2f, cy - h, cx + g * 1.25f, cy + h);
                    canvas.drawRoundRect(rect, h, h, paint);
                    canvas.drawLine(cx, cy - g * 0.8f, cx, cy - g * 1.15f, paint);
                    canvas.drawLine(cx, cy + g * 0.8f, cx, cy + g * 1.15f, paint);
                    canvas.restore();
                    break;
                }
                default: { // GLYPH_EXTERNAL: a box with an arrow leaving its top-right corner
                    path.reset();
                    path.moveTo(cx + g * 0.1f, cy - g * 0.75f);
                    path.lineTo(cx - g * 0.75f, cy - g * 0.75f);
                    path.lineTo(cx - g * 0.75f, cy + g * 0.75f);
                    path.lineTo(cx + g * 0.75f, cy + g * 0.75f);
                    path.lineTo(cx + g * 0.75f, cy - g * 0.1f);
                    canvas.drawPath(path, paint);
                    float tipX = cx + g * 0.8f;
                    float tipY = cy - g * 0.8f;
                    canvas.drawLine(cx - g * 0.05f, cy + g * 0.05f, tipX, tipY, paint);
                    canvas.drawLine(tipX, tipY, tipX - g * 0.6f, tipY, paint);
                    canvas.drawLine(tipX, tipY, tipX, tipY + g * 0.6f, paint);
                    break;
                }
            }
        }
    }
}
