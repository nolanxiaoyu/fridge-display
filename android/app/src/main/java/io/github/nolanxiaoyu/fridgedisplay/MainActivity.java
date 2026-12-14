package io.github.nolanxiaoyu.fridgedisplay;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.content.pm.PackageManager;
import android.Manifest;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.speech.RecognizerIntent;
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

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int BACKGROUND = Color.rgb(248, 249, 252);
    private static final int TEXT = Color.rgb(25, 40, 67);
    private static final String SAVED_LINK = "verified-household";
    private static final int CAPTURE_QR = 21;
    private static final int PICK_QR = 22;
    private static final int CAPTURE_RECEIPT = 23, PICK_RECEIPT = 24, VOICE = 25;
    private boolean local, ready;
    private Mandarin microphone;
    private AlertDialog listening;
    private String queuedKind, queuedText;
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private SharedPreferences connection;
    private WebView web;
    private TextView status;
    private int attempt;
    private File pendingPhoto;
    private boolean awaitingQr;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        connection = getSharedPreferences("fridge-display", MODE_PRIVATE);
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(BACKGROUND);
        if (state != null) {
            awaitingQr = state.getBoolean("awaitingQr");
            var name = state.getString("pendingPhoto");
            if (name != null) pendingPhoto = new File(cameraDirectory(), name);
        }
        var saved = savedLink();
        if (awaitingQr) showSetup("");
        else if (connection.getBoolean("phone-mode", false)) usePhone();
        else if (saved == null) showSetup("");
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
        content.addView(label("Keep groceries on this phone, even without Wi-Fi.", 17));
        var phone = button("Use this phone", this::usePhone);
        phone.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(39, 93, 225)));
        phone.setTextColor(Color.WHITE);
        content.addView(phone);
        var savedPair = savedLink();
        if (savedPair != null && !savedPair.display()) {
            content.addView(button("Copy from computer", () -> copyFromComputer(savedPair)));
        }
        var shared = label("Share a computer inventory", 22);
        shared.setPadding(0, dp(28), 0, 0);
        content.addView(shared);
        var directions = label("On your computer, choose Pair a device. Take a photo of the Phone or Fridge screen code, or choose a saved QR image.", 17);
        directions.setPadding(0, dp(13), 0, dp(16));
        content.addView(directions);
        var scan = button("Scan pairing QR", () -> capturePhoto(CAPTURE_QR));
        content.addView(scan);
        content.addView(button("Choose QR image", () -> pickImage(PICK_QR)));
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

    private void chooseReceipt() {
        new AlertDialog.Builder(this).setTitle("Read a receipt")
                .setItems(new String[]{"Take a photo", "Choose an image"}, (dialog, choice) -> {
                    if (choice == 0) capturePhoto(CAPTURE_RECEIPT);
                    else pickImage(PICK_RECEIPT);
                }).show();
    }

    private void chooseSpeech() {
        new AlertDialog.Builder(this).setTitle("Voice entry")
                .setItems(new String[]{"中文 · Offline Mandarin", "中文 · System speech", "English · System speech", "Use keyboard dictation"},
                    (dialog, choice) -> {
                        if (choice == 0) { offlineVoice(); return; }
                        if (choice == 3) { dictation(); return; }
                        var speech = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                        speech.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                        speech.putExtra(RecognizerIntent.EXTRA_LANGUAGE, choice == 1 ? "zh-CN" : "en-US");
                        speech.putExtra(RecognizerIntent.EXTRA_PROMPT, choice == 1 ? "十二个鸡蛋，五个苹果" : "Twelve eggs and five apples");
                        speech.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                        try { startActivityForResult(speech, VOICE); }
                        catch (RuntimeException unavailable) { dictation(); }
                    }).show();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code, permissions, grants);
        if (code != VOICE || web == null) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) offlineVoice();
        else inform("Microphone permission denied. Choose keyboard dictation or Add list.");
    }

    private void offlineVoice() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, VOICE);
            return;
        }
        final var session = new Mandarin();
        microphone = session;
        listening = new AlertDialog.Builder(this).setTitle("Offline Mandarin")
                .setMessage("Preparing the on-device model…")
                .setNegativeButton("Cancel", (dialog, choice) -> cancelVoice())
                .setOnCancelListener(dialog -> cancelVoice())
                .setPositiveButton("Done", null).show();
        var done = listening.getButton(AlertDialog.BUTTON_POSITIVE);
        done.setEnabled(false);
        done.setOnClickListener(view -> {
            session.stop();
            done.setEnabled(false);
            listening.setMessage("Preparing your list…");
        });
        network.execute(() -> {
            String result;
            try {
                result = session.listen(getApplicationContext(), () -> runOnUiThread(() -> {
                    if (microphone == session) {
                        listening.setMessage("Listening for up to 30 seconds.\n试着说“十二个鸡蛋，五个苹果”。");
                        done.setEnabled(true);
                    }
                }));
            } catch (Exception | LinkageError | OutOfMemoryError failure) { result = null; }
            final String words = result;
            runOnUiThread(() -> {
                if (isDestroyed() || microphone != session) return;
                cancelVoice();
                if (words == null) inform("Offline speech unavailable. Try system speech or keyboard dictation.");
                else if (words.isEmpty()) inform("No speech detected. Try again closer to the microphone.");
                else submitText("mandarin", words);
            });
        });
    }

    private void cancelVoice() {
        if (microphone != null) microphone.stop();
        microphone = null;
        if (listening != null) listening.dismiss();
        listening = null;
    }

    @Override
    protected void onPause() {
        cancelVoice();
        super.onPause();
    }

    private void dictation() {
        var text = new EditText(this);
        text.setHint("Tap your keyboard microphone or type here");
        text.setMinLines(3);
        text.setPadding(dp(20), dp(8), dp(20), dp(8));
        new AlertDialog.Builder(this).setTitle("Keyboard dictation").setView(text)
                .setPositiveButton("Review", (dialog, choice) -> submitText("voice", text.getText().toString()))
                .setNegativeButton("Cancel", null).show();
    }

    private void readReceipt(Uri image, File photo) {
        final int operation = ++attempt;
        inform("Reading receipt on this phone…");
        network.execute(() -> {
            String value;
            try { value = ReceiptReader.read(getContentResolver(), image); }
            catch (Exception | LinkageError | OutOfMemoryError failure) { value = ""; }
            finally { if (photo != null) photo.delete(); }
            String result = value;
            runOnUiThread(() -> {
                if (isDestroyed() || operation != attempt) return;
                if (result.trim().isEmpty()) inform("Could not read the receipt. Try a closer, well-lit photo.");
                else submitText("receipt", result);
            });
        });
    }

    // Pass text to a draft only. No page has a native camera or speech interface.
    private void submitText(String kind, String text) {
        if (text == null || text.trim().isEmpty() || web == null) return;
        if (local) sendDraft(kind, text);
        else {
            var preview = new EditText(this);
            preview.setText(text);
            preview.setMaxLines(8);
            preview.setPadding(dp(20), dp(8), dp(20), dp(8));
            new AlertDialog.Builder(this).setTitle("Share text with the paired page?")
                    .setMessage("Remove any private details first. Only the text below goes to the shared page.")
                    .setView(preview).setNegativeButton("Cancel", null)
                    .setPositiveButton("Continue", (dialog, choice) -> sendDraft(kind, preview.getText().toString())).show();
        }
    }

    private void sendDraft(String kind, String text) {
        if (web == null) return;
        if (!ready) {
            queuedKind = kind;
            queuedText = text;
            return;
        }
        if (kind.equals("copy") && (!local || !OfflineSite.owns(Uri.parse(web.getUrl())))) return;
        String script = "typeof window.fridgeCapture === 'function' && window.fridgeCapture("
                + JSONObject.quote(kind) + "," + JSONObject.quote(text) + ")";
        if (local) script = "(() => {const apply = () => " + script + ";"
                + "if (window.fridgeCapture) return apply();"
                + "window.addEventListener('fridge-ready', apply, {once:true}); return true;})()";
        web.evaluateJavascript(script, accepted -> {
            if (!"true".equals(accepted)) inform("Open your inventory and close other forms first. Update the computer if paired.");
        });
    }

    private void copyFromComputer(PairLink pair) {
        new AlertDialog.Builder(this).setTitle("Copy to this phone?")
                .setMessage("Copy missing batches from the paired computer once. Existing phone items stay unchanged. Future edits stay separate.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Copy", (dialog, choice) -> {
                    int current = ++attempt;
                    status.setText("Reading the computer inventory…");
                    network.execute(() -> {
                        String payload;
                        try { payload = readInventory(pair); }
                        catch (Exception failure) { payload = null; }
                        final String result = payload;
                        runOnUiThread(() -> {
                            if (isDestroyed() || attempt != current) return;
                            if (result == null) {
                                status.setText("Could not copy. Check your computer and Wi-Fi, then try again.");
                                return;
                            }
                            usePhone();
                            sendDraft("copy", result);
                        });
                    });
                }).show();
    }

    private static String readInventory(PairLink pair) throws Exception {
        var request = (HttpURLConnection) pair.origin().resolve("/api/inventory").toURL().openConnection();
        try {
            request.setInstanceFollowRedirects(false);
            request.setConnectTimeout(5000);
            request.setReadTimeout(8000);
            request.setRequestProperty("Authorization", "Bearer " + pair.key());
            if (request.getResponseCode() != 200) throw new IOException();
            try (var input = request.getInputStream(); var bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = input.read(buffer)) != -1) {
                    if (bytes.size() + n > 4000000) throw new IOException("Inventory too large");
                    bytes.write(buffer, 0, n);
                }
                var inventory = new JSONObject(bytes.toString("UTF-8"));
                if (!inventory.getString("role").equals("admin")) throw new IOException();
                var batches = inventory.getJSONArray("batches");
                for (int i = 0; i < batches.length(); i++) {
                    batches.getJSONObject(i).remove("profile");
                    batches.getJSONObject(i).remove("lookup");
                }
                return batches.toString();
            }
        } finally { request.disconnect(); }
    }

    private void inform(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private void usePhone() {
        attempt++;
        connection.edit().putBoolean("phone-mode", true).apply();
        showInventory(null);
    }

    private void capturePhoto(int code) {
        try {
            File directory = cameraDirectory();
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Camera cache unavailable");
            pendingPhoto = File.createTempFile("pairing-", ".jpg", directory);
            var uri = photoUri(pendingPhoto);
            var capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            capture.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            capture.setClipData(ClipData.newRawUri("Fridge pairing photo", uri));
            capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            awaitingQr = code == CAPTURE_QR;
            startActivityForResult(capture, code);
        } catch (IOException | RuntimeException error) {
            awaitingQr = false;
            if (pendingPhoto != null) pendingPhoto.delete();
            pendingPhoto = null;
            inform("Camera unavailable. Choose a saved image instead.");
        }
    }

    private void pickImage(int code) {
        try {
            var picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
            awaitingQr = code == PICK_QR;
            startActivityForResult(picker, code);
        } catch (RuntimeException error) {
            awaitingQr = false;
            inform("Could not open the image picker.");
        }
    }

    private File cameraDirectory() {
        return new File(getCacheDir(), "pairing-camera");
    }

    private Uri photoUri(File file) {
        return FileProvider.getUriForFile(this, getPackageName() + ".pairing", file);
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("awaitingQr", awaitingQr);
        if (pendingPhoto != null) state.putString("pendingPhoto", pendingPhoto.getName());
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == VOICE) {
            var results = data == null ? null : data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (resultCode == RESULT_OK && results != null && !results.isEmpty()) submitText("voice", results.get(0));
            else if (resultCode != RESULT_CANCELED) dictation();
            return;
        }
        boolean receipt = requestCode == CAPTURE_RECEIPT || requestCode == PICK_RECEIPT;
        if (!receipt && requestCode != CAPTURE_QR && requestCode != PICK_QR) return;
        awaitingQr = false;
        final File photo = pendingPhoto;
        pendingPhoto = null;
        final Uri image = (requestCode == CAPTURE_QR || requestCode == CAPTURE_RECEIPT) && photo != null && photo.length() > 0
                ? photoUri(photo) : data == null ? null : data.getData();
        if (photo != null) {
            revokeUriPermission(photoUri(photo), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        }
        if (resultCode != RESULT_OK || image == null) {
            if (photo != null) photo.delete();
            if (resultCode == RESULT_OK) inform("No photo received. Choose a saved image instead.");
            return;
        }
        if (receipt) {
            readReceipt(image, photo);
            return;
        }
        final int currentAttempt = ++attempt;
        status.setText("Reading the pairing QR code…");
        network.execute(() -> {
            String link = null;
            try {
                var bitmap = readQrPhoto(image);
                try {
                    int width = bitmap.getWidth();
                    int height = bitmap.getHeight();
                    var pixels = new int[width * height];
                    bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
                    link = QrDecoder.decode(pixels, width, height);
                } finally { bitmap.recycle(); }
            } catch (Exception unreadable) {
                // An unreadable photo should leave the user on the pairing screen.
            } finally { if (photo != null) photo.delete(); }
            final String decoded = link;
            runOnUiThread(() -> {
                if (isDestroyed() || currentAttempt != attempt) return;
                if (decoded == null) status.setText("No QR code found. Move closer and keep the whole code in the photo.");
                else confirmLink(decoded);
            });
        });
    }

    private Bitmap readQrPhoto(Uri image) throws IOException {
        var options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (var input = getContentResolver().openInputStream(image)) {
            BitmapFactory.decodeStream(input, null, options);
        }
        if (options.outWidth <= 0 || options.outHeight <= 0) throw new IOException("Invalid image");
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 1600) {
            options.inSampleSize *= 2;
        }
        try (var input = getContentResolver().openInputStream(image)) {
            var decoded = BitmapFactory.decodeStream(input, null, options);
            if (decoded == null) throw new IOException("Invalid image");
            return decoded;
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
                connection.edit().putString(SAVED_LINK, pair.page()).putBoolean("phone-mode", false).apply();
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
        closeWeb();
        local = pair == null;
        var root = rootView();
        var controls = new LinearLayout(this);
        controls.setGravity(Gravity.END);
        controls.setPadding(dp(8), dp(3), dp(8), dp(3));
        if (local || !pair.display()) {
            controls.addView(button("Receipt", this::chooseReceipt), new LinearLayout.LayoutParams(0, -2, 1));
            controls.addView(button("Voice", this::chooseSpeech), new LinearLayout.LayoutParams(0, -2, 1));
        }
        controls.addView(button("Connection", () -> showSetup(local ? "Phone inventory stored separately on this device." : "Connected to " + pair.origin())));
        root.addView(controls, new LinearLayout.LayoutParams(-1, -2));
        web = new WebView(this);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        var settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (local) settings.setBlockNetworkLoads(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                var url = request.getUrl();
                if (pair == null ? OfflineSite.owns(url) : pair.matchesOrigin(url.toString())) return false;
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
                if (pair == null) return OfflineSite.load(getAssets(), request.getUrl());
                return pair.matchesOrigin(request.getUrl().toString()) ? null : OfflineSite.blocked();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view != web) return;
                ready = true;
                if (queuedText != null) {
                    sendDraft(queuedKind, queuedText);
                    queuedText = null;
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && web == view) {
                    showSetup(pair == null ? "Phone view unavailable. Update Android System WebView." : "Server unavailable. Use this phone or tap Reconnect.");
                }
            }
        });
        web.loadUrl(local ? OfflineSite.ORIGIN + "/" : pair.page());
    }

    private void forget() {
        var old = savedLink();
        connection.edit().remove(SAVED_LINK).apply();
        if (old != null) android.webkit.WebStorage.getInstance().deleteOrigin(old.origin().toString());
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
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setTextColor(Color.rgb(33, 77, 171));
        var background = new GradientDrawable();
        background.setColor(Color.rgb(229, 238, 255));
        background.setCornerRadius(dp(11));
        button.setBackground(new android.graphics.drawable.InsetDrawable(
                new android.graphics.drawable.RippleDrawable(
                        android.content.res.ColorStateList.valueOf(0x223469ea), background, null), dp(3)));
        button.setStateListAnimator(null);
        button.setPadding(dp(12), dp(8), dp(12), dp(8));
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
        button.setText(title);
        button.setOnClickListener(view -> action.run());
        return button;
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    private void closeWeb() {
        ready = false;
        queuedText = null;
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
