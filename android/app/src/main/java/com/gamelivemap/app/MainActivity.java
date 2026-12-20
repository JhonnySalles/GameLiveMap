package com.gamelivemap.app;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  private MapWebViewPlugin mapWebViewPlugin;
  private OnBackPressedCallback backCallback;

  public void setMapWebViewPlugin(MapWebViewPlugin plugin) {
    this.mapWebViewPlugin = plugin;
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(MapWebViewPlugin.class);
    super.onCreate(savedInstanceState);

    backCallback = new OnBackPressedCallback(true) {
      @Override
      public void handleOnBackPressed() {
        if (mapWebViewPlugin != null && mapWebViewPlugin.handleBackGesture()) {
          return;
        }
        setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        setEnabled(true);
      }
    };
    getOnBackPressedDispatcher().addCallback(this, backCallback);
  }
}
