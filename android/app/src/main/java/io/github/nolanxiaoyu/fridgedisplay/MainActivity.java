package io.github.nolanxiaoyu.fridgedisplay;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.integration.android.IntentIntegrator;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int BACKGROUND = Color.rgb(238, 244, 240);
    private static final int TEXT = Color.rgb(23, 56, 47);
    private static final String SAVED_LINK = "verified-household";
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private SharedPreferences connection;
    private WebView web;
    private TextView status;
    private int attempt;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        connection = getSharedPreferences("fridge-display", MODE_PRIVATE);
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(BACKGROUND);
        var saved = savedLink();
        if (saved == null) showSetup("");
        else connect(saved);
    }

    private PairLink savedLink() {
        var saved = connection.getString(SAVED_LINK, "");
        if (saved.isEmpty()) return null;
        try { return PairLink.parse(saved); }
        catch (IllegalArgumentException error) {
            connection.edit().remove(SAVED_LINK).apply();
            return null;
        }
    }

    private void showSetup(String message) {
        attempt++;
        closeWeb();
        var root = rootView();
        var scroll = new ScrollView(this);
        root.addView(scroll);
        var content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(24), dp(36), dp(24), dp(28));
        scroll.addView(content);
        var title = label("Fridge Display", 34);
        title.setTypeface(null, Typeface.BOLD);
        content.addView(title);
        content.addView(label("Connect to your fridge", 22));
        var directions = label("On your computer, open Fridge Display and choose Pair a device. Scan the Phone or Fridge screen code.", 17);
        directions.setPadding(0, dp(13), 0, dp(16));
        content.addView(directions);
        var scan = button("Scan pairing QR", this::scanCode);
        scan.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(23, 102, 78)));
        scan.setTextColor(Color.WHITE);
        content.addView(scan);
        content.addView(button("Use a pairing link", this::enterLink));
        if (savedLink() != null) {
            content.addView(button("Reconnect", () -> {
                var saved = savedLink();
                if (saved != null) connect(saved);
            }));
            content.addView(button("Forget this fridge", this::forget));
        }
        status = label(message, 16);
        status.setPadding(0, dp(12), 0, 0);
        status.setAccessibilityLiveRegion(TextView.ACCESSIBILITY_LIVE_REGION_POLITE);
        content.addView(status);
    }

    @SuppressWarnings("deprecation")
    private void scanCode() {
        try {
            var scanner = new IntentIntegrator(this);
            scanner.setDesiredBarcodeFormats("QR_CODE");
            scanner.setPrompt("Scan a Fridge Display pairing QR code");
            scanner.setBeepEnabled(false);
            scanner.setOrientationLocked(false);
            scanner.initiateScan();
        } catch (ActivityNotFoundException error) {
            status.setText("Camera unavailable. Use a pairing link instead.");
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        var result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
        if (result == null) {
            super.onActivityResult(requestCode, resultCode, data);
        } else if (result.getContents() != null) {
            confirmLink(result.getContents());
        }
    }

    private void enterLink() {
        var input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine(true);
        input.setHint("Paste the full household link");
        var wrapper = new LinearLayout(this);
        wrapper.setPadding(dp(20), 0, dp(20), 0);
        wrapper.addView(input, new LinearLayout.LayoutParams(-1, -2));
        new AlertDialog.Builder(this).setTitle("Use a pairing link").setView(wrapper)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Continue", (dialog, which) -> confirmLink(input.getText().toString()))
                .show();
    }

    private void confirmLink(String raw) {
        final PairLink pair;
        try { pair = PairLink.parse(raw); }
        catch (IllegalArgumentException error) {
            status.setText("Use a Fridge Display pairing code for a private Wi-Fi address or HTTPS server.");
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle(pair.display() ? "Connect as a fridge screen?" : "Connect to your fridge?")
                .setMessage(pair.origin().toString())
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Connect", (dialog, which) -> connect(pair))
                .show();
    }

    private void connect(PairLink pair) {
        showSetup("Connecting to the fridge server…");
        int currentAttempt = attempt;
        network.execute(() -> {
            String error;
            try { error = checkConnection(pair); }
            catch (Exception failure) {
                error = "Could not reach the fridge server. Keep it running and connect to the same Wi-Fi.";
            }
            final String message = error;
            runOnUiThread(() -> {
                if (isDestroyed() || currentAttempt != attempt) return;
                if (message != null) {
                    status.setText(message);
                    return;
                }
                connection.edit().putString(SAVED_LINK, pair.page()).apply();
                showInventory(pair);
            });
        });
    }

    private static String checkConnection(PairLink pair) throws Exception {
        var url = pair.origin().resolve("/api/session").toURL();
        var request = (HttpURLConnection) url.openConnection();
        try {
            request.setInstanceFollowRedirects(false);
            request.setConnectTimeout(4500);
            request.setReadTimeout(4500);
            request.setRequestProperty("Authorization", "Bearer " + pair.key());
            int response = request.getResponseCode();
            if (response == 401 || response == 403) return "This link has expired or is invalid. Scan a new code.";
            if (response == 404) return "Update Fridge Display on your computer, then scan the new pairing code.";
            if (response != 200) return "The server did not accept the connection.";
            try (var stream = request.getInputStream(); var result = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[128];
                int size;
                while ((size = stream.read(buffer)) != -1) {
                    if (result.size() + size > 1024) throw new IOException("Unexpected session response");
                    result.write(buffer, 0, size);
                }
                var role = new JSONObject(result.toString(StandardCharsets.UTF_8.name())).optString("role");
                return role.equals(pair.display() ? "display" : "admin") ? null : "This pairing link has the wrong access role.";
            }
        } finally { request.disconnect(); }
    }

    private void showInventory(PairLink pair) {
        var root = rootView();
        var controls = new LinearLayout(this);
        controls.setGravity(Gravity.END);
        controls.setPadding(dp(8), 0, dp(8), 0);
        controls.addView(button("Connection", () -> showSetup("Connected to " + pair.origin())));
        root.addView(controls, new LinearLayout.LayoutParams(-1, -2));
        web = new WebView(this);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        var settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                var url = request.getUrl();
                if (pair.matchesOrigin(url.toString())) return false;
                if (request.isForMainFrame() && request.hasGesture()
                        && ("http".equals(url.getScheme()) || "https".equals(url.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url.toString()))); }
                    catch (ActivityNotFoundException error) {
                        Toast.makeText(MainActivity.this, "No browser available to open the link.", Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return pair.matchesOrigin(request.getUrl().toString()) ? null
                        : new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && web == view) {
                    showSetup("The fridge server is unavailable. Check the connection and tap Reconnect.");
                }
            }
        });
        web.loadUrl(pair.page());
    }

    private void forget() {
        connection.edit().remove(SAVED_LINK).apply();
        android.webkit.WebStorage.getInstance().deleteAllData();
        showSetup("This device is disconnected.");
    }

    private LinearLayout rootView() {
        var container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(BACKGROUND);
        container.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(container);
        container.requestApplyInsets();
        return container;
    }

    private TextView label(String text, int size) {
        var label = new TextView(this);
        label.setTextColor(TEXT);
        label.setTextSize(size);
        label.setText(text);
        return label;
    }

    private Button button(String title, Runnable action) {
        var button = new Button(this);
        button.setAllCaps(false);
        button.setText(title);
        button.setOnClickListener(view -> action.run());
        return button;
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    private void closeWeb() {
        if (web == null) return;
        var view = web;
        web = null;
        view.stopLoading();
        if (view.getParent() instanceof LinearLayout parent) parent.removeView(view);
        view.destroy();
    }

    @Override
    protected void onDestroy() {
        closeWeb();
        network.shutdownNow();
        super.onDestroy();
    }
}
