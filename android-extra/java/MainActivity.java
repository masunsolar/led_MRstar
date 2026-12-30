package com.fitaled.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FitaSleepPlugin.class); // antes do super: é ele que monta a ponte com o JavaScript
        super.onCreate(savedInstanceState);
    }
}
