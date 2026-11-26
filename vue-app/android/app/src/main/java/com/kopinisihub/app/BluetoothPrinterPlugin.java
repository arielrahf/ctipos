package com.kopinisihub.app;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(
    name = "BluetoothPrinter",
    permissions = {
        @Permission(alias = "bluetoothConnect", strings = { Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = "bluetoothScan", strings = { Manifest.permission.BLUETOOTH_SCAN }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class BluetoothPrinterPlugin extends Plugin {
    private static final UUID SERIAL_PORT_PROFILE =
        UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final long DISCOVERY_TIMEOUT_MS = 20000L;
    private static final int MAX_RECEIPT_BYTES = 1024 * 1024;
    private static final int PRINTER_WRITE_CHUNK_BYTES = 128;
    private static final long PRINTER_WRITE_DELAY_MS = 20L;
    private static final long PRINTER_MINIMUM_DRAIN_DELAY_MS = 1500L;
    private static final long PRINTER_MILLISECONDS_PER_TEXT_LINE = 45L;
    private static final long PRINTER_MILLISECONDS_PER_RASTER_ROW = 3L;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Map<String, BluetoothDevice> discoveredDevices = new LinkedHashMap<>();
    private BroadcastReceiver discoveryReceiver;
    private PluginCall discoveryCall;
    private Runnable discoveryTimeout;

    @PluginMethod
    public void listPairedDevices(PluginCall call) {
        if (needsBluetoothPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "listDevicesPermissionCallback");
            return;
        }
        resolvePairedDevices(call);
    }

    @PermissionCallback
    private void listDevicesPermissionCallback(PluginCall call) {
        if (needsBluetoothPermission()) {
            call.reject("Izin Bluetooth diperlukan untuk melihat perangkat yang sudah dipasangkan.");
            return;
        }
        resolvePairedDevices(call);
    }

    @PluginMethod
    public void openBluetoothSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));
            call.resolve();
        } catch (Exception error) {
            call.reject("Pengaturan Bluetooth tidak dapat dibuka.", error);
        }
    }

    @PluginMethod
    public void scanForDevices(PluginCall call) {
        if (needsScanPermissions()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                requestPermissionForAliases(
                    new String[] { "bluetoothScan", "bluetoothConnect" },
                    call,
                    "scanPermissionCallback"
                );
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                requestPermissionForAlias("location", call, "scanPermissionCallback");
            } else {
                startDeviceDiscovery(call);
            }
            return;
        }
        startDeviceDiscovery(call);
    }

    @PermissionCallback
    private void scanPermissionCallback(PluginCall call) {
        if (needsScanPermissions()) {
            call.reject("Izin Bluetooth diperlukan untuk mencari printer di sekitar.");
            return;
        }
        startDeviceDiscovery(call);
    }

    @PluginMethod
    public void pairDevice(PluginCall call) {
        String address = call.getString("address");
        if (address == null || address.trim().isEmpty()) {
            call.reject("Pilih perangkat Bluetooth terlebih dahulu.");
            return;
        }
        if (needsBluetoothPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "pairPermissionCallback");
            return;
        }
        createBond(call, address);
    }

    @PermissionCallback
    private void pairPermissionCallback(PluginCall call) {
        String address = call.getString("address");
        if (needsBluetoothPermission()) {
            call.reject("Izin Bluetooth diperlukan untuk memasangkan printer.");
            return;
        }
        createBond(call, address);
    }

    @PluginMethod
    public void printText(PluginCall call) {
        String address = call.getString("address");
        String text = call.getString("text");
        Integer requestedCopies = call.getInt("copies");
        int copies = requestedCopies == null ? 1 : requestedCopies;
        Integer requestedCopyDelaySeconds = call.getInt("copyDelaySeconds");
        int copyDelaySeconds = requestedCopyDelaySeconds == null ? 0 : requestedCopyDelaySeconds;

        if (address == null || address.trim().isEmpty()) {
            call.reject("Alamat printer Bluetooth belum dipilih.");
            return;
        }
        if (text == null || text.trim().isEmpty()) {
            call.reject("Isi nota kosong.");
            return;
        }
        if (copies < 1 || copies > 5) {
            call.reject("Jumlah cetak harus antara 1 sampai 5.");
            return;
        }
        if (copyDelaySeconds < 0 || copyDelaySeconds > 60) {
            call.reject("Jeda antar cetakan harus antara 0 sampai 60 detik.");
            return;
        }
        if (needsBluetoothPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "printPermissionCallback");
            return;
        }
        printOnWorker(call, address, text.getBytes(StandardCharsets.UTF_8), copies, copyDelaySeconds);
    }

    @PluginMethod
    public void printRaw(PluginCall call) {
        String address = call.getString("address");
        String data = call.getString("data");
        Integer requestedCopies = call.getInt("copies");
        int copies = requestedCopies == null ? 1 : requestedCopies;
        Integer requestedCopyDelaySeconds = call.getInt("copyDelaySeconds");
        int copyDelaySeconds = requestedCopyDelaySeconds == null ? 0 : requestedCopyDelaySeconds;

        if (address == null || address.trim().isEmpty()) {
            call.reject("Alamat printer Bluetooth belum dipilih.");
            return;
        }
        if (data == null || data.trim().isEmpty()) {
            call.reject("Data nota untuk printer kosong.");
            return;
        }
        if (copies < 1 || copies > 5) {
            call.reject("Jumlah cetak harus antara 1 sampai 5.");
            return;
        }
        if (copyDelaySeconds < 0 || copyDelaySeconds > 60) {
            call.reject("Jeda antar cetakan harus antara 0 sampai 60 detik.");
            return;
        }
        byte[] receipt;
        try {
            receipt = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            call.reject("Data nota untuk printer tidak valid.", error);
            return;
        }
        if (receipt.length == 0 || receipt.length > MAX_RECEIPT_BYTES) {
            call.reject("Ukuran data nota tidak valid.");
            return;
        }
        if (needsBluetoothPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "printPermissionCallback");
            return;
        }
        printOnWorker(call, address, receipt, copies, copyDelaySeconds);
    }

    @PermissionCallback
    private void printPermissionCallback(PluginCall call) {
        if (needsBluetoothPermission()) {
            call.reject("Izin Bluetooth diperlukan untuk mencetak.");
            return;
        }
        String address = call.getString("address");
        Integer requestedCopies = call.getInt("copies");
        Integer requestedCopyDelaySeconds = call.getInt("copyDelaySeconds");
        int copies = requestedCopies == null ? 1 : requestedCopies;
        int copyDelaySeconds = requestedCopyDelaySeconds == null ? 0 : requestedCopyDelaySeconds;
        if (address == null || address.trim().isEmpty()) {
            call.reject("Alamat printer Bluetooth belum dipilih.");
            return;
        }
        if (copies < 1 || copies > 5) {
            call.reject("Jumlah cetak harus antara 1 sampai 5.");
            return;
        }
        if (copyDelaySeconds < 0 || copyDelaySeconds > 60) {
            call.reject("Jeda antar cetakan harus antara 0 sampai 60 detik.");
            return;
        }
        byte[] receipt;
        try {
            String data = call.getString("data");
            if (data != null) {
                receipt = Base64.decode(data, Base64.DEFAULT);
            } else {
                String text = call.getString("text");
                if (text == null) {
                    call.reject("Isi nota kosong.");
                    return;
                }
                receipt = text.getBytes(StandardCharsets.UTF_8);
            }
        } catch (IllegalArgumentException error) {
            call.reject("Data nota untuk printer tidak valid.", error);
            return;
        }
        if (receipt.length == 0 || receipt.length > MAX_RECEIPT_BYTES) {
            call.reject("Ukuran data nota tidak valid.");
            return;
        }
        printOnWorker(call, address, receipt, copies, copyDelaySeconds);
    }

    private boolean needsBluetoothPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) !=
                PackageManager.PERMISSION_GRANTED;
    }

    private boolean needsScanPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN) !=
                    PackageManager.PERMISSION_GRANTED ||
                needsBluetoothPermission();
        }
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) !=
                PackageManager.PERMISSION_GRANTED;
    }

    private BluetoothAdapter getBluetoothAdapter() {
        BluetoothManager manager =
            (BluetoothManager) getContext().getSystemService(android.content.Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    private void resolvePairedDevices(PluginCall call) {
        try {
            BluetoothAdapter adapter = getBluetoothAdapter();
            if (adapter == null) {
                call.reject("Perangkat ini tidak memiliki Bluetooth.");
                return;
            }
            Set<BluetoothDevice> pairedDevices = adapter.getBondedDevices();
            List<BluetoothDevice> sortedDevices = new ArrayList<>(pairedDevices);
            sortedDevices.sort((left, right) -> safeDeviceName(left).compareToIgnoreCase(safeDeviceName(right)));

            JSArray devices = new JSArray();
            for (BluetoothDevice device : sortedDevices) {
                JSObject item = new JSObject();
                item.put("name", safeDeviceName(device));
                item.put("address", device.getAddress());
                devices.put(item);
            }
            JSObject result = new JSObject();
            result.put("devices", devices);
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject("Izin Bluetooth ditolak. Izinkan akses Bluetooth lalu coba lagi.", error);
        } catch (Exception error) {
            call.reject("Perangkat Bluetooth yang sudah dipasangkan gagal dimuat.", error);
        }
    }

    private void startDeviceDiscovery(PluginCall call) {
        if (discoveryCall != null) {
            call.reject("Pencarian Bluetooth sedang berlangsung.");
            return;
        }
        discoveryCall = call;
        try {
            BluetoothAdapter adapter = getBluetoothAdapter();
            if (adapter == null) {
                finishDeviceDiscovery(null, "Perangkat ini tidak memiliki Bluetooth.");
                return;
            }
            if (!adapter.isEnabled()) {
                finishDeviceDiscovery(null, "Aktifkan Bluetooth terlebih dahulu.");
                return;
            }

            discoveredDevices.clear();
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                discoveredDevices.put(device.getAddress(), device);
            }
            registerDiscoveryReceiver();
            if (!adapter.isDiscovering() && !adapter.startDiscovery()) {
                finishDeviceDiscovery(adapter, "Pencarian Bluetooth tidak dapat dimulai.");
                return;
            }
            discoveryTimeout = () -> finishDeviceDiscovery(adapter, null);
            mainHandler.postDelayed(discoveryTimeout, DISCOVERY_TIMEOUT_MS);
        } catch (SecurityException error) {
            finishDeviceDiscovery(null, "Izin Bluetooth ditolak. Izinkan akses perangkat terdekat lalu coba lagi.", error);
        } catch (Exception error) {
            finishDeviceDiscovery(null, "Pencarian Bluetooth gagal dimulai.", error);
        }
    }

    private void registerDiscoveryReceiver() {
        IntentFilter filter = new IntentFilter(BluetoothDevice.ACTION_FOUND);
        filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
        discoveryReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent.getAction();
                if (BluetoothDevice.ACTION_FOUND.equals(action)) {
                    try {
                        BluetoothDevice device = getBluetoothDevice(intent);
                        if (device != null) {
                            discoveredDevices.put(device.getAddress(), device);
                        }
                    } catch (SecurityException error) {
                        finishDeviceDiscovery(null, "Izin Bluetooth dicabut saat pencarian berlangsung.", error);
                    }
                } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)) {
                    finishDeviceDiscovery(null, null);
                }
            }
        };
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(discoveryReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            getContext().registerReceiver(discoveryReceiver, filter);
        }
    }

    @SuppressWarnings("deprecation")
    private BluetoothDevice getBluetoothDevice(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class);
        }
        return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
    }

    private void finishDeviceDiscovery(BluetoothAdapter adapter, String errorMessage) {
        finishDeviceDiscovery(adapter, errorMessage, null);
    }

    private void finishDeviceDiscovery(BluetoothAdapter adapter, String errorMessage, Exception error) {
        if (discoveryTimeout != null) {
            mainHandler.removeCallbacks(discoveryTimeout);
            discoveryTimeout = null;
        }
        if (discoveryReceiver != null) {
            try {
                getContext().unregisterReceiver(discoveryReceiver);
            } catch (IllegalArgumentException ignored) {
                // The receiver may already have been unregistered by the discovery callback.
            }
            discoveryReceiver = null;
        }

        PluginCall call = discoveryCall;
        discoveryCall = null;
        if (call == null) return;

        if (adapter != null) {
            try {
                if (adapter.isDiscovering()) adapter.cancelDiscovery();
            } catch (SecurityException cancelError) {
                if (error == null) error = cancelError;
            }
        }
        if (errorMessage != null) {
            call.reject(errorMessage, error);
            return;
        }
        try {
            call.resolve(createDeviceListResult(discoveredDevices.values()));
        } catch (Exception resultError) {
            call.reject("Daftar perangkat Bluetooth gagal disiapkan.", resultError);
        }
    }

    private JSObject createDeviceListResult(Iterable<BluetoothDevice> devices) {
        List<BluetoothDevice> sortedDevices = new ArrayList<>();
        for (BluetoothDevice device : devices) sortedDevices.add(device);
        Collections.sort(sortedDevices, (left, right) ->
            safeDeviceName(left).compareToIgnoreCase(safeDeviceName(right))
        );

        JSArray resultDevices = new JSArray();
        for (BluetoothDevice device : sortedDevices) {
            JSObject item = new JSObject();
            item.put("name", safeDeviceName(device));
            item.put("address", device.getAddress());
            item.put("paired", device.getBondState() == BluetoothDevice.BOND_BONDED);
            resultDevices.put(item);
        }
        JSObject result = new JSObject();
        result.put("devices", resultDevices);
        return result;
    }

    private void createBond(PluginCall call, String address) {
        try {
            BluetoothAdapter adapter = getBluetoothAdapter();
            if (adapter == null) {
                call.reject("Perangkat ini tidak memiliki Bluetooth.");
                return;
            }
            if (!adapter.isEnabled()) {
                call.reject("Aktifkan Bluetooth terlebih dahulu.");
                return;
            }
            BluetoothDevice device = adapter.getRemoteDevice(address);
            if (device.getBondState() == BluetoothDevice.BOND_BONDED) {
                JSObject result = new JSObject();
                result.put("paired", true);
                result.put("name", safeDeviceName(device));
                call.resolve(result);
                return;
            }
            if (!device.createBond()) {
                call.reject("Android tidak dapat memulai pairing. Pastikan printer menyala dan siap dipasangkan.");
                return;
            }
            JSObject result = new JSObject();
            result.put("paired", false);
            result.put("name", safeDeviceName(device));
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject("Izin Bluetooth ditolak. Izinkan akses perangkat terdekat lalu coba lagi.", error);
        } catch (Exception error) {
            call.reject("Pairing printer gagal dimulai.", error);
        }
    }

    private String safeDeviceName(BluetoothDevice device) {
        try {
            String name = device.getName();
            return name == null || name.trim().isEmpty() ? "Printer Bluetooth" : name.trim();
        } catch (SecurityException error) {
            return "Printer Bluetooth";
        }
    }

    private void printOnWorker(
        PluginCall call,
        String address,
        byte[] receipt,
        int copies,
        int copyDelaySeconds
    ) {
        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                BluetoothAdapter adapter = getBluetoothAdapter();
                if (adapter == null) throw new IOException("Perangkat ini tidak memiliki Bluetooth.");
                if (!adapter.isEnabled()) throw new IOException("Aktifkan Bluetooth terlebih dahulu.");

                BluetoothDevice device = adapter.getRemoteDevice(address);
                byte[] initialize = new byte[] { 0x1B, 0x40 };
                byte[] feedPaper = new byte[] { 0x1B, 0x64, 0x03 };
                for (int copy = 0; copy < copies; copy++) {
                    if (copy > 0 && copyDelaySeconds > 0) {
                        if (socket != null) {
                            socket.close();
                            socket = null;
                        }
                        Thread.sleep(copyDelaySeconds * 1000L);
                    }
                    if (socket == null) {
                        socket = connectToPrinter(device);
                    }
                    OutputStream output = socket.getOutputStream();
                    output.write(initialize);
                    writeReceiptInChunks(output, receipt);
                    output.write('\n');
                    output.write(feedPaper);
                    output.flush();
                    Thread.sleep(estimatePrinterDrainDelayMs(receipt));
                }
                call.resolve();
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                call.reject("Cetak Bluetooth terhenti.", error);
            } catch (Exception error) {
                call.reject("Cetak Bluetooth gagal: " +
                    (error.getMessage() == null ? "koneksi printer bermasalah." : error.getMessage()), error);
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (IOException ignored) {
                        // The print result has already been resolved or rejected.
                    }
                }
            }
        }, "BluetoothPrinter").start();
    }

    private void writeReceiptInChunks(OutputStream output, byte[] receipt)
        throws IOException, InterruptedException {
        for (int offset = 0; offset < receipt.length; offset += PRINTER_WRITE_CHUNK_BYTES) {
            int length = Math.min(PRINTER_WRITE_CHUNK_BYTES, receipt.length - offset);
            output.write(receipt, offset, length);
            output.flush();
            if (offset + length < receipt.length) {
                Thread.sleep(PRINTER_WRITE_DELAY_MS);
            }
        }
    }

    private long estimatePrinterDrainDelayMs(byte[] receipt) {
        // SPP printers do not provide a reliable physical-print-complete acknowledgement.
        long textLines = 4;
        long rasterRows = 0;
        int offset = 0;
        while (offset < receipt.length) {
            if (offset + 8 <= receipt.length
                && (receipt[offset] & 0xFF) == 0x1D
                && (receipt[offset + 1] & 0xFF) == 0x76
                && (receipt[offset + 2] & 0xFF) == 0x30) {
                int widthBytes = (receipt[offset + 4] & 0xFF)
                    | ((receipt[offset + 5] & 0xFF) << 8);
                int height = (receipt[offset + 6] & 0xFF)
                    | ((receipt[offset + 7] & 0xFF) << 8);
                long rasterDataLength = (long) widthBytes * height;
                if (rasterDataLength <= receipt.length - offset - 8L) {
                    rasterRows += height;
                    offset += 8 + (int) rasterDataLength;
                    continue;
                }
            }
            if ((receipt[offset] & 0xFF) == 0x0A) textLines += 1;
            offset += 1;
        }

        long estimatedDelay =
            textLines * PRINTER_MILLISECONDS_PER_TEXT_LINE
                + rasterRows * PRINTER_MILLISECONDS_PER_RASTER_ROW;
        return Math.max(PRINTER_MINIMUM_DRAIN_DELAY_MS, estimatedDelay);
    }

    private BluetoothSocket connectToPrinter(BluetoothDevice device) throws IOException {
        BluetoothSocket socket = null;
        try {
            socket = device.createRfcommSocketToServiceRecord(SERIAL_PORT_PROFILE);
            socket.connect();
            return socket;
        } catch (IOException secureError) {
            if (socket != null) {
                try {
                    socket.close();
                } catch (IOException closeError) {
                    secureError.addSuppressed(closeError);
                }
            }
        }

        socket = device.createInsecureRfcommSocketToServiceRecord(SERIAL_PORT_PROFILE);
        socket.connect();
        return socket;
    }
}
