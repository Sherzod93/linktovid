package uz.oyinlar.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;

/** Окно приложения: страницы игр из assets/www. Наружу ничего не открывается. */
public class MainActivity extends Activity {
    // Модули JS не грузятся с file://, поэтому страницы «живут» на выдуманном https-адресе и отдаются из APK.
    private static final String HOST = "app.invalid";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html", "js", "text/javascript", "css", "text/css", "json", "application/json",
            "mp3", "audio/mpeg", "wav", "audio/wav", "png", "image/png", "svg", "image/svg+xml");

    private WebView web;
    private Bt bt;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.wine));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Dialogs());
        bt = new Bt(this, web);
        web.addJavascriptInterface(bt, "NativeBt");
        setContentView(web);
        if (Build.VERSION.SDK_INT >= 30) web.setOnApplyWindowInsetsListener(MainActivity::avoidBars);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        web.loadUrl(HOME);
    }

    /** С Android 15 окно рисуется под строкой состояния и кнопками — отодвигаем страницу. */
    private static WindowInsets avoidBars(View v, WindowInsets all) {
        Insets i = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        View parent = (View) v.getParent();
        parent.setPadding(i.left, i.top, i.right, i.bottom);
        return WindowInsets.CONSUMED;
    }

    private void back() {
        web.evaluateJavascript("window.appBack ? window.appBack() : false", (r) -> {
            if (!"true".equals(r)) moveTaskToBack(true);
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        back();
    }

    @Override
    protected void onDestroy() {
        bt.destroy();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        bt.onPermissions(results);
    }

    @Override
    protected void onActivityResult(int code, int result, android.content.Intent data) {
        super.onActivityResult(code, result, data);
        bt.onResult(code, result);
    }

    private class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
            String path = req.getUrl().getPath();
            if (!HOST.equals(req.getUrl().getHost()) || path == null || path.contains("..")) return missing();
            try {
                String type = TYPES.getOrDefault(path.substring(path.lastIndexOf('.') + 1), "application/octet-stream");
                return new WebResourceResponse(type, type.startsWith("text/") || type.endsWith("json") ? "utf-8" : null, getAssets().open("www" + path));
            } catch (IOException e) {
                return missing();
            }
        }

        private WebResourceResponse missing() {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Map.of(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            return !HOST.equals(req.getUrl().getHost());
        }
    }

    /** confirm() страницы — обычным окном, без строки с адресом. */
    private class Dialogs extends WebChromeClient {
        @Override
        public boolean onJsConfirm(WebView v, String url, String text, JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(text)
                    .setPositiveButton("Ha", (d, w) -> result.confirm())
                    .setNegativeButton("Yoʻq", (d, w) -> result.cancel())
                    .setOnCancelListener((d) -> result.cancel())
                    .show();
            return true;
        }
    }
}
