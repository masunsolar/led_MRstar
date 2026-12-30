package com.fitaled.app;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Ponte entre o JavaScript (native-ble.js) e o SleepService. */
@CapacitorPlugin(name = "FitaSleep", permissions = { @Permission(alias = "aviso", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class FitaSleepPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        // Android 13+: pede para mostrar a notificação. Sem ela o serviço funciona igual.
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("aviso") == PermissionState.PROMPT) {
            requestPermissionForAlias("aviso", call, "afterPermission");
        } else {
            launch(call);
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        launch(call);
    }

    private void launch(PluginCall call) {
        String deviceId = call.getString("deviceId");
        if (deviceId == null || call.getArray("steps") == null) {
            call.reject("Faltou deviceId ou steps");
            return;
        }
        Intent i = new Intent(getContext(), SleepService.class);
        i.putExtra("deviceId", deviceId);
        i.putExtra("steps", call.getArray("steps").toString());
        try {
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i);
            else getContext().startService(i);
            call.resolve(new JSObject());
        } catch (RuntimeException e) { // o Android recusa começar com o app já fora da tela
            call.reject("O Android não deixou iniciar: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SleepService.class));
        call.resolve();
    }
}
