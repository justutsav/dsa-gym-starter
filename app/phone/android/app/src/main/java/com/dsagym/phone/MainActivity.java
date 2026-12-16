package com.dsagym.phone;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ContestAlarmsPlugin.class);
        super.onCreate(savedInstanceState);
        // back closes the page's top sheet (phone/src/Sheet.tsx); with none open, Android does what it always does
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript("window.phoneBack?.()", (closed) -> {
                    if ("true".equals(closed)) return;
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true); // Android keeps the app alive behind the home screen: back must come here again then
                });
            }
        });
    }
}
