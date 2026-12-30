package com.fitaled.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import java.text.DateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Cumpre a agenda do Dormir com a tela apagada.
 *
 * O Android congela o JavaScript de um app fora da tela, mas mantém vivo um
 * "foreground service": um serviço com notificação visível, para a pessoa saber
 * que algo está rodando. Ele não conhece o protocolo da fita: recebe do
 * JavaScript os bytes prontos com a hora de cada um e só escreve na FFF3.
 */
@SuppressLint("MissingPermission") // o app só chega aqui depois de conectar, já com a permissão
public class SleepService extends Service {
    private static final String TAG = "FitaSleep";
    private static final UUID SERVICE = UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb");
    private static final UUID WRITE = UUID.fromString("0000fff3-0000-1000-8000-00805f9b34fb");
    private static final long RETRY_MS = 5000;
    private static final long GIVE_UP_MS = 10 * 60_000; // depois do fim, insiste no "desligar" por 10 min
    private static final long LINGER_MS = 30_000; // dá tempo de o app soltar a conexão dele também
    private static final long WRITE_GAP_MS = 100;

    private static class Step {
        long at;
        List<byte[]> frames = new ArrayList<>();
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<Step> steps = new ArrayDeque<>();
    private PowerManager.WakeLock wake;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic out;
    private String deviceId;
    private long until;

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        main.removeCallbacksAndMessages(null);
        steps.clear();
        try {
            JSONArray list = new JSONArray(intent.getStringExtra("steps"));
            for (int i = 0; i < list.length(); i++) {
                JSONObject o = list.getJSONObject(i);
                Step s = new Step();
                s.at = o.getLong("at");
                JSONArray frames = o.getJSONArray("frames");
                for (int j = 0; j < frames.length(); j++) s.frames.add(bytes(frames.getString(j)));
                steps.add(s);
            }
        } catch (JSONException | RuntimeException e) {
            Log.e(TAG, "agenda inválida", e);
            steps.clear();
        }
        until = steps.isEmpty() ? System.currentTimeMillis() : steps.getLast().at;
        // o Android exige a notificação em poucos segundos, mesmo se for para parar logo
        try {
            Notification n = notification();
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            else startForeground(1, n);
        } catch (RuntimeException e) { // permissão de Bluetooth retirada
            Log.e(TAG, "sem permissão para rodar", e);
            steps.clear();
        }
        String id = intent.getStringExtra("deviceId");
        if (steps.isEmpty() || id == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!id.equals(deviceId)) closeGatt();
        deviceId = id;
        if (wake == null) {
            wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "fita:dormir");
            wake.setReferenceCounted(false);
        }
        wake.acquire(Math.max(0, until - System.currentTimeMillis()) + GIVE_UP_MS + LINGER_MS); // o prazo solta sozinho se algo travar
        if (gatt == null) connect();
        tick();
        return START_REDELIVER_INTENT; // se o Android matar o serviço, recomeça com a mesma agenda
    }

    /** Envia o passo mais recente que já venceu; os anteriores a ele não importam mais. */
    private void tick() {
        long now = System.currentTimeMillis();
        if (now > until + GIVE_UP_MS) {
            Log.w(TAG, "não consegui falar com a fita; desistindo");
            stopSelf();
            return;
        }
        if (out != null) {
            Step due = null;
            while (!steps.isEmpty() && steps.peek().at <= now) due = steps.poll();
            if (due != null) {
                final Step step = due;
                for (int i = 0; i < step.frames.size(); i++) {
                    final byte[] frame = step.frames.get(i);
                    main.postDelayed(() -> write(frame), i * WRITE_GAP_MS);
                }
                if (steps.isEmpty()) {
                    // repete o "desligar": a escrita é sem resposta e pode se perder
                    main.postDelayed(() -> { for (byte[] f : step.frames) write(f); }, 1500);
                    main.postDelayed(this::stopSelf, LINGER_MS);
                    return;
                }
            }
        }
        Step next = steps.peek();
        long delay = next == null || next.at <= now ? 1000 : Math.min(next.at - now, 30_000);
        main.postDelayed(this::tick, delay);
    }

    @SuppressWarnings("deprecation") // a forma antiga de escrever vale para todas as versões
    private void write(byte[] frame) {
        if (gatt == null || out == null) return;
        out.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
        out.setValue(frame);
        if (!gatt.writeCharacteristic(out)) Log.w(TAG, "escrita recusada");
    }

    private void connect() {
        try {
            BluetoothAdapter adapter = ((BluetoothManager) getSystemService(BLUETOOTH_SERVICE)).getAdapter();
            gatt = adapter.getRemoteDevice(deviceId).connectGatt(this, false, callback, 2 /* TRANSPORT_LE */);
        } catch (RuntimeException e) { // Bluetooth desligado ou sem permissão
            Log.w(TAG, "conexão falhou", e);
            gatt = null;
        }
        if (gatt == null) main.postDelayed(this::connect, RETRY_MS);
    }

    private void closeGatt() {
        out = null;
        if (gatt != null) gatt.close();
        gatt = null;
    }

    // Os avisos do Bluetooth chegam em outra thread; tudo volta para a principal.
    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            main.post(() -> {
                if (g != gatt) return;
                if (state == BluetoothProfile.STATE_CONNECTED) {
                    g.discoverServices();
                } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
                    closeGatt();
                    main.postDelayed(() -> { if (gatt == null) connect(); }, RETRY_MS);
                }
            });
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            main.post(() -> {
                if (g != gatt) return;
                BluetoothGattService s = g.getService(SERVICE);
                out = s == null ? null : s.getCharacteristic(WRITE);
                if (out == null) g.disconnect(); // cai no STATE_DISCONNECTED e tenta de novo
            });
        }
    };

    private Notification notification() {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel c = new NotificationChannel("dormir", "Dormir", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(c);
            b = new Notification.Builder(this, "dormir");
        } else {
            b = new Notification.Builder(this);
        }
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("A luz apaga às " + DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(until)))
            .setContentText("Pode bloquear o celular.")
            .setContentIntent(open)
            .setOngoing(true)
            .build();
    }

    private static byte[] bytes(String hex) {
        byte[] b = new byte[hex.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return b;
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (gatt != null) gatt.disconnect();
        closeGatt();
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }
}
