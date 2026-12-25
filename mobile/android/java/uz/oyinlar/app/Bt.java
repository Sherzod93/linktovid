package uz.oyinlar.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.DeflaterOutputStream;
import java.util.zip.InflaterInputStream;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Связь двух телефонов по Bluetooth (RFCOMM, с сопряжением). Страница зовёт методы через window.NativeBt,
 * события получает в window.onBt — вид событий описан в mobile/web/link.js.
 * Сообщение в канале: длина (4 байта) и сжатый текст.
 * Все поля меняются только в главном потоке; чтение, запись и ожидание — в своих потоках.
 */
@SuppressLint("MissingPermission") // разрешения проверяет withPermissions()
class Bt {
    private static final UUID SERVICE = UUID.fromString("6f1c2a5e-3d0b-4c57-9a41-7e2b8d90c3f4");
    private static final int ASK = 1;
    private static final int VISIBLE = 2;
    private static final int ENABLE = 3;
    private static final int MAX = 4 << 20; // больше сообщений в играх не бывает — защита памяти

    private final Activity app;
    private final WebView web;
    private final BluetoothAdapter adapter;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private Runnable next; // что сделать после ответа на запрос разрешения
    private int session; // номер попытки: события прежних соединений не принимаем
    private Closeable waiting; // серверный или ещё не соединённый сокет
    private BluetoothSocket socket;
    private DataOutputStream out;
    private boolean listening; // приёмник поиска зарегистрирован

    Bt(Activity app, WebView web) {
        this.app = app;
        this.web = web;
        BluetoothManager m = (BluetoothManager) app.getSystemService(Context.BLUETOOTH_SERVICE);
        adapter = m == null ? null : m.getAdapter();
    }

    // ---------- зовёт страница ----------

    /** Ждать партнёра. visible — сделать телефон видимым для поиска (система спросит согласие). */
    @JavascriptInterface
    public void host(boolean visible) {
        app.runOnUiThread(() -> withPermissions(() -> {
            if (visible) {
                Intent i = new Intent(BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE);
                app.startActivityForResult(i.putExtra(BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 300), VISIBLE);
            } else listen();
        }));
    }

    /** Искать телефоны: сначала уже знакомые, потом те, что рядом. */
    @JavascriptInterface
    public void scan() {
        app.runOnUiThread(() -> withPermissions(() -> {
            if (adapter.isEnabled()) search();
            else app.startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), ENABLE);
        }));
    }

    @JavascriptInterface
    public void connect(String address) {
        app.runOnUiThread(() -> withPermissions(() -> open(address)));
    }

    @JavascriptInterface
    public void send(String text) {
        app.runOnUiThread(() -> {
            DataOutputStream to = out;
            int mine = session;
            if (to == null) return;
            writer.execute(() -> {
                try {
                    byte[] data = pack(text);
                    to.writeInt(data.length);
                    to.write(data);
                    to.flush();
                } catch (IOException e) {
                    app.runOnUiThread(() -> lost(mine));
                }
            });
        });
    }

    /** Закрыть после того, как уйдёт уже отправленное. */
    @JavascriptInterface
    public void close() {
        app.runOnUiThread(() -> {
            int mine = session;
            writer.execute(() -> app.runOnUiThread(() -> lost(mine)));
        });
    }

    // ---------- ответы системы ----------

    void onPermissions(int[] results) {
        Runnable then = next;
        next = null;
        boolean ok = results.length > 0;
        // на Android 12+ нужны все; раньше — точное местоположение, без него поиск молчит
        for (int r : results) ok &= r == PackageManager.PERMISSION_GRANTED;
        if (then == null) return;
        if (ok) then.run();
        else error("Bluetooth uchun ruxsat berilmadi. Telefon sozlamalarida ruxsat bering.");
    }

    void onResult(int code, int result) {
        if (code == VISIBLE) {
            if (result == Activity.RESULT_CANCELED) error("Telefon koʻrinadigan boʻlmasa, sherik uni topolmaydi.");
            else listen();
        }
        if (code == ENABLE) {
            if (result == Activity.RESULT_OK) search();
            else error("Bluetooth yoqilmagan.");
        }
    }

    void destroy() {
        session++;
        drop();
        if (listening) app.unregisterReceiver(finder);
        listening = false;
        writer.shutdown();
    }

    // ---------- сама связь ----------

    private void withPermissions(Runnable then) {
        if (adapter == null) {
            error("Bu telefonda Bluetooth yoʻq.");
            return;
        }
        String[] need = Build.VERSION.SDK_INT >= 31
                ? new String[] {Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE}
                : new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
        for (String p : need) {
            if (app.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                next = then;
                app.requestPermissions(need, ASK);
                return;
            }
        }
        then.run();
    }

    private void listen() {
        int mine = restart();
        BluetoothServerSocket server;
        try {
            server = adapter.listenUsingRfcommWithServiceRecord("Oyinlar", SERVICE);
        } catch (IOException | SecurityException e) {
            error("Bluetooth yoqilmagan.");
            return;
        }
        waiting = server;
        state("waiting", null);
        new Thread(() -> {
            try {
                BluetoothSocket s = server.accept();
                server.close(); // партнёр один — больше никого не ждём
                app.runOnUiThread(() -> connected(mine, s));
            } catch (IOException e) {
                app.runOnUiThread(() -> failed(mine, "Ulanish uzildi. Qayta urinib koʻring."));
            }
        }).start();
    }

    private void search() {
        if (!listening) {
            IntentFilter f = new IntentFilter(BluetoothDevice.ACTION_FOUND);
            f.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
            app.registerReceiver(finder, f); // только системные события
            listening = true;
        }
        for (BluetoothDevice d : adapter.getBondedDevices()) found(d);
        adapter.cancelDiscovery();
        if (adapter.startDiscovery()) event("scan", "on", true);
        else error(Build.VERSION.SDK_INT < 31 ? "Qidirish boshlanmadi. Joylashuvni (GPS) yoqing." : "Qidirish boshlanmadi. Bluetoothni oʻchirib-yoqing.");
    }

    private final BroadcastReceiver finder = new BroadcastReceiver() {
        @Override
        @SuppressWarnings("deprecation")
        public void onReceive(Context c, Intent i) {
            if (BluetoothDevice.ACTION_FOUND.equals(i.getAction())) found(i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE));
            else event("scan", "on", false);
        }
    };

    /** Наушники, часы и колонки не показываем. */
    private void found(BluetoothDevice d) {
        if (d == null || d.getName() == null) return;
        BluetoothClass k = d.getBluetoothClass();
        int major = k == null ? BluetoothClass.Device.Major.UNCATEGORIZED : k.getMajorDeviceClass();
        if (major != BluetoothClass.Device.Major.PHONE && major != BluetoothClass.Device.Major.COMPUTER && major != BluetoothClass.Device.Major.UNCATEGORIZED) return;
        event("device", "id", d.getAddress(), "name", d.getName());
    }

    private void open(String address) {
        if (!BluetoothAdapter.checkBluetoothAddress(address)) return;
        int mine = restart();
        adapter.cancelDiscovery(); // поиск мешает соединению
        BluetoothSocket s;
        try {
            s = adapter.getRemoteDevice(address).createRfcommSocketToServiceRecord(SERVICE);
        } catch (IOException e) {
            failed(mine, "Ulanib boʻlmadi.");
            return;
        }
        waiting = s;
        state("connecting", null);
        new Thread(() -> {
            try {
                s.connect();
                app.runOnUiThread(() -> connected(mine, s));
            } catch (IOException | SecurityException e) {
                app.runOnUiThread(() -> failed(mine, "Ulanib boʻlmadi. Sherigingiz «Oʻyin ochish» ni bosganini tekshiring."));
            }
        }).start();
    }

    private void connected(int mine, BluetoothSocket s) {
        if (mine != session) {
            shut(s);
            return;
        }
        DataInputStream in;
        try {
            in = new DataInputStream(s.getInputStream());
            out = new DataOutputStream(s.getOutputStream());
        } catch (IOException e) {
            shut(s);
            failed(mine, "Ulanib boʻlmadi.");
            return;
        }
        waiting = null;
        socket = s;
        state("connected", s.getRemoteDevice().getName());
        new Thread(() -> {
            try {
                for (;;) {
                    int n = in.readInt();
                    if (n <= 0 || n > MAX) throw new IOException("длина " + n);
                    byte[] data = new byte[n];
                    in.readFully(data);
                    String text = unpack(data);
                    app.runOnUiThread(() -> {
                        if (mine == session) event("message", "text", text);
                    });
                }
            } catch (IOException e) {
                app.runOnUiThread(() -> lost(mine));
            }
        }).start();
    }

    private static byte[] pack(String text) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (DeflaterOutputStream z = new DeflaterOutputStream(buf)) {
            z.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return buf.toByteArray();
    }

    private static String unpack(byte[] data) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InflaterInputStream z = new InflaterInputStream(new ByteArrayInputStream(data))) {
            byte[] part = new byte[16384];
            for (int n; (n = z.read(part)) > 0; ) {
                buf.write(part, 0, n);
                if (buf.size() > MAX) throw new IOException("слишком длинное сообщение");
            }
        }
        return new String(buf.toByteArray(), StandardCharsets.UTF_8);
    }

    private int restart() {
        session++;
        drop();
        return session;
    }

    private void drop() {
        shut(waiting);
        shut(socket);
        waiting = null;
        socket = null;
        out = null;
    }

    private static void shut(Closeable c) {
        try {
            if (c != null) c.close();
        } catch (IOException ignored) {
            // уже закрыт
        }
    }

    private void lost(int mine) {
        if (mine != session) return;
        restart();
        state("off", null);
    }

    private void failed(int mine, String text) {
        if (mine != session) return;
        restart();
        error(text);
    }

    // ---------- события странице ----------

    private void state(String s, String name) {
        event("state", "state", s, "name", name);
    }

    private void error(String text) {
        event("error", "text", text);
    }

    private void event(String type, Object... pairs) {
        try {
            JSONObject o = new JSONObject().put("type", type);
            for (int i = 0; i < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
            web.evaluateJavascript("window.onBt && window.onBt(" + o + ")", null);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
