package in.rakshak.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import org.json.JSONObject;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/* Rakshak Android app: the web app runs from the APK's assets on a private https origin. */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private WebView web;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private PermissionRequest pendingPerm;
    private ValueCallback<Uri[]> fileCb;
    private SpeechRecognizer sr;
    private boolean listening = false;
    private String srLang = "en-IN";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        web.setBackgroundColor(0xFF03050C);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setUserAgentString(s.getUserAgentString() + " RakshakAndroid/1.0");

        tts = new TextToSpeech(this, st -> ttsReady = st == TextToSpeech.SUCCESS);
        web.addJavascriptInterface(new Native(), "RakshakNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p == null || p.equals("/") || p.isEmpty()) p = "/index.html";
                try {
                    InputStream in = getAssets().open("www" + p);
                    Map<String, String> h = new HashMap<>();
                    h.put("Cache-Control", "no-cache");
                    return new WebResourceResponse(mime(p), "utf-8", 200, "OK", h, in);
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), null);
                }
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest req) {
                runOnUiThread(() -> {
                    ArrayList<String> need = new ArrayList<>();
                    for (String res : req.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && !has(Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && !has(Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
                    }
                    if (need.isEmpty()) req.grant(req.getResources());
                    else { pendingPerm = req; requestPermissions(need.toArray(new String[0]), 7); }
                });
            }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("image/*");
                try { startActivityForResult(Intent.createChooser(i, "Choose a photo"), 9); }
                catch (Exception e) { fileCb = null; return false; }
                return true;
            }
        });

        if (b != null) web.restoreState(b); else web.loadUrl(START);
    }

    private boolean has(String p) { return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == 8) {
            if (has(Manifest.permission.RECORD_AUDIO)) beginListening(); else { listening = false; js("onError", "'permission'"); }
            return;
        }
        if (code == 7 && pendingPerm != null) {
            ArrayList<String> ok = new ArrayList<>();
            for (String r : pendingPerm.getResources()) {
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && has(Manifest.permission.CAMERA)) ok.add(r);
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && has(Manifest.permission.RECORD_AUDIO)) ok.add(r);
            }
            if (ok.isEmpty()) pendingPerm.deny(); else pendingPerm.grant(ok.toArray(new String[0]));
            pendingPerm = null;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == 9 && fileCb != null) {
            Uri[] out = null;
            if (result == RESULT_OK && data != null && data.getData() != null) out = new Uri[]{data.getData()};
            fileCb.onReceiveValue(out);
            fileCb = null;
        }
    }

    @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onDestroy() { listening = false; if (sr != null) sr.destroy(); if (tts != null) tts.shutdown(); web.destroy(); super.onDestroy(); }

    /* ---------- live call listening: Android's built-in speech recogniser, restarted after every sentence ---------- */
    private void js(String fn, String arg) {
        runOnUiThread(() -> web.evaluateJavascript("window.RKNativeSR && RKNativeSR." + fn + "(" + arg + ")", null));
    }
    private void beginListening() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { listening = false; js("onError", "'unavailable'"); return; }
        if (sr == null) {
            sr = SpeechRecognizer.createSpeechRecognizer(this);
            sr.setRecognitionListener(new RecognitionListener() {
                public void onReadyForSpeech(Bundle p) { }
                public void onBeginningOfSpeech() { }
                public void onRmsChanged(float db) { js("onLevel", String.valueOf(db)); }
                public void onBufferReceived(byte[] b) { }
                public void onEndOfSpeech() { }
                public void onError(int e) {
                    if (e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) { listening = false; js("onError", "'permission'"); return; }
                    restart(e == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ? 600 : 150);
                }
                public void onResults(Bundle r) { send(r, true); restart(50); }
                public void onPartialResults(Bundle r) { send(r, false); }
                public void onEvent(int t, Bundle p) { }
            });
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, srLang);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
        try { sr.startListening(i); } catch (Exception ex) { restart(800); }
    }
    private void send(Bundle r, boolean fin) {
        java.util.ArrayList<String> m = r.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (m != null && !m.isEmpty() && m.get(0) != null && !m.get(0).isEmpty()) js("onResult", JSONObject.quote(m.get(0)) + "," + fin);
    }
    private void restart(long ms) {
        if (!listening) return;
        web.postDelayed(() -> { if (listening) beginListening(); }, ms);
    }

    private static String mime(String p) {
        String l = p.toLowerCase(Locale.ROOT);
        if (l.endsWith(".html")) return "text/html";
        if (l.endsWith(".js")) return "application/javascript";
        if (l.endsWith(".css")) return "text/css";
        if (l.endsWith(".svg")) return "image/svg+xml";
        if (l.endsWith(".png")) return "image/png";
        if (l.endsWith(".json") || l.endsWith(".webmanifest")) return "application/json";
        return "application/octet-stream";
    }

    /* Text-to-speech bridge: Android WebView has no speechSynthesis, so the app speaks through this. */
    public class Native {
        @JavascriptInterface public boolean ready() { return ttsReady; }
        @JavascriptInterface public void speak(String text, String lang, float rate, float pitch, boolean flush) {
            if (!ttsReady) return;
            Locale loc = lang != null && lang.startsWith("hi") ? new Locale("hi", "IN") : new Locale("en", "IN");
            if (tts.isLanguageAvailable(loc) < TextToSpeech.LANG_AVAILABLE) loc = Locale.ENGLISH;
            tts.setLanguage(loc);
            tts.setSpeechRate(rate);
            tts.setPitch(pitch);
            tts.speak(text, flush ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, "rk" + System.nanoTime());
        }
        @JavascriptInterface public void stop() { if (ttsReady) tts.stop(); }
        // Family Mandate: is a phone or VoIP call in progress? AudioManager.getMode needs no extra permission.
        @JavascriptInterface public boolean inCall() {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            int m = am == null ? 0 : am.getMode();
            return m == android.media.AudioManager.MODE_IN_CALL || m == android.media.AudioManager.MODE_IN_COMMUNICATION;
        }
        @JavascriptInterface public boolean speaking() { return ttsReady && tts.isSpeaking(); }
        @JavascriptInterface public void startListening(String lang) {
            runOnUiThread(() -> {
                srLang = lang != null && lang.startsWith("hi") ? "hi-IN" : "en-IN";
                listening = true;
                if (has(Manifest.permission.RECORD_AUDIO)) beginListening();
                else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 8);
            });
        }
        @JavascriptInterface public void stopListening() {
            runOnUiThread(() -> { listening = false; if (sr != null) { sr.cancel(); } });
        }
    }
}
