package com.gamelivemap.app;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MapWebView")
public class MapWebViewPlugin extends Plugin {
  private WebView mapWebView;
  private int topInsetPx = 0;
  private boolean mapVisible = false;
  private boolean overlayOpen = false;

  @Override
  public void load() {
    super.load();
    if (getActivity() instanceof MainActivity) {
      ((MainActivity) getActivity()).setMapWebViewPlugin(this);
    }
  }

  public boolean handleBackGesture() {
    WebView bridgeWebView = getBridge() != null ? getBridge().getWebView() : null;

    if (overlayOpen) {
      if (bridgeWebView != null) {
        bridgeWebView.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('glm:android-back', { detail: { target: 'overlay' } }))",
          null
        );
      }
      return true;
    }

    if (mapWebView != null && mapVisible && mapWebView.getVisibility() == View.VISIBLE) {
      if (mapWebView.canGoBack()) {
        mapWebView.goBack();
        return true;
      }
      mapVisible = false;
      mapWebView.setVisibility(View.GONE);
      if (bridgeWebView != null) {
        bridgeWebView.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('glm:android-back', { detail: { target: 'map' } }))",
          null
        );
      }
      return true;
    }

    return false;
  }

  @SuppressLint("SetJavaScriptEnabled")
  private void ensureMapWebView() {
    if (mapWebView != null) {
      return;
    }

    WebView bridgeWebView = getBridge().getWebView();
    ViewGroup parent = (ViewGroup) bridgeWebView.getParent();

    mapWebView = new WebView(getContext());
    mapWebView.setBackgroundColor(Color.parseColor("#070A10"));

    WebSettings settings = mapWebView.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setSupportZoom(true);
    settings.setBuiltInZoomControls(true);
    settings.setDisplayZoomControls(false);
    settings.setUseWideViewPort(true);
    settings.setLoadWithOverviewMode(true);
    settings.setJavaScriptCanOpenWindowsAutomatically(true);
    settings.setSupportMultipleWindows(true);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

    String defaultUa = settings.getUserAgentString();
    if (defaultUa != null) {
      settings.setUserAgentString(defaultUa.replace("; wv)", ")"));
    }

    CookieManager.getInstance().setAcceptCookie(true);
    CookieManager.getInstance().setAcceptThirdPartyCookies(mapWebView, true);

    mapWebView.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri uri = request != null ? request.getUrl() : null;
        if (uri == null) {
          return false;
        }
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
        if ("http".equals(scheme) || "https".equals(scheme)) {
          return false;
        }
        try {
          getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
          // Ignora esquemas sem manipulador instalado
        }
        return true;
      }

      @Override
      public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        if (url != null) {
          JSObject data = new JSObject();
          data.put("url", url);
          notifyListeners("urlChanged", data);
        }
      }
    });

    mapWebView.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
        WebView.HitTestResult hit = view.getHitTestResult();
        if (hit != null && hit.getExtra() != null) {
          String targetUrl = hit.getExtra();
          if (targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) {
            view.loadUrl(targetUrl);
          }
        }
        return false;
      }
    });

    CoordinatorLayout.LayoutParams params = new CoordinatorLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    );
    params.topMargin = Math.max(0, topInsetPx);
    mapWebView.setLayoutParams(params);
    mapWebView.setVisibility(View.GONE);
    parent.addView(mapWebView);
  }

  private void applyTopMargin() {
    if (mapWebView == null) {
      return;
    }
    WebView bridgeWebView = getBridge() != null ? getBridge().getWebView() : null;
    int bridgeTop = bridgeWebView != null ? Math.max(0, bridgeWebView.getTop()) : 0;
    ViewGroup.LayoutParams rawParams = mapWebView.getLayoutParams();
    if (rawParams instanceof ViewGroup.MarginLayoutParams) {
      ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) rawParams;
      int safeTop = bridgeTop + Math.max(0, topInsetPx);
      if (params.topMargin != safeTop) {
        params.topMargin = safeTop;
        mapWebView.setLayoutParams(params);
      }
    }
  }

  @PluginMethod
  public void loadUrl(PluginCall call) {
    String url = call.getString("url", "");
    Integer requestedTopInset = call.getInt("topInsetPx");
    if (requestedTopInset != null) {
      topInsetPx = Math.max(0, requestedTopInset);
    }
    if (url == null || url.trim().isEmpty()) {
      call.reject("URL do mapa nao informada.");
      return;
    }
    final String finalUrl = url.trim();
    getActivity().runOnUiThread(() -> {
      ensureMapWebView();
      applyTopMargin();
      mapVisible = true;
      mapWebView.setVisibility(overlayOpen ? View.GONE : View.VISIBLE);
      mapWebView.loadUrl(finalUrl);
      call.resolve();
    });
  }

  @PluginMethod
  public void setVisible(PluginCall call) {
    boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", false));
    Integer requestedTopInset = call.getInt("topInsetPx");
    if (requestedTopInset != null) {
      topInsetPx = Math.max(0, requestedTopInset);
    }
    getActivity().runOnUiThread(() -> {
      mapVisible = visible;
      if (mapWebView != null) {
        applyTopMargin();
        mapWebView.setVisibility((mapVisible && !overlayOpen) ? View.VISIBLE : View.GONE);
      }
      call.resolve();
    });
  }

  @PluginMethod
  public void setTopInset(PluginCall call) {
    int inset = call.getInt("topInsetPx", 0);
    topInsetPx = Math.max(0, inset);
    getActivity().runOnUiThread(() -> {
      applyTopMargin();
      call.resolve();
    });
  }

  @PluginMethod
  public void setOverlayState(PluginCall call) {
    boolean nextOverlay = Boolean.TRUE.equals(call.getBoolean("overlayOpen", false));
    getActivity().runOnUiThread(() -> {
      overlayOpen = nextOverlay;
      if (mapWebView != null) {
        mapWebView.setVisibility((mapVisible && !overlayOpen) ? View.VISIBLE : View.GONE);
      }
      call.resolve();
    });
  }

  @PluginMethod
  public void evaluateScript(PluginCall call) {
    String script = call.getString("script", "");
    getActivity().runOnUiThread(() -> {
      if (mapWebView == null || script == null || script.isEmpty()) {
        call.resolve();
        return;
      }
      mapWebView.evaluateJavascript(script, value -> {
        JSObject ret = new JSObject();
        ret.put("result", value);
        call.resolve(ret);
      });
    });
  }
}
