package com.kopinisihub.app;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;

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
import java.util.List;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(
    name = "BluetoothPrinter",
    permissions = {
        @Permission(alias = "bluetoothConnect", strings = { Manifest.permission.BLUETOOTH_CONNECT })
    }
)
public class BluetoothPrinterPlugin extends Plugin {
    private static final UUID SERIAL_PORT_PROFILE =
        UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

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
    public void printText(PluginCall call) {
        String address = call.getString("address");
        String text = call.getString("text");
        Integer requestedCopies = call.getInt("copies");
        int copies = requestedCopies == null ? 1 : requestedCopies;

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
        if (needsBluetoothPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "printPermissionCallback");
            return;
        }
        printOnWorker(call, address, text, copies);
    }

    @PermissionCallback
    private void printPermissionCallback(PluginCall call) {
        if (needsBluetoothPermission()) {
            call.reject("Izin Bluetooth diperlukan untuk mencetak.");
            return;
        }
        String address = call.getString("address");
        String text = call.getString("text");
        Integer requestedCopies = call.getInt("copies");
        printOnWorker(call, address, text, requestedCopies == null ? 1 : requestedCopies);
    }

    private boolean needsBluetoothPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) !=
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

    private String safeDeviceName(BluetoothDevice device) {
        try {
            String name = device.getName();
            return name == null || name.trim().isEmpty() ? "Printer Bluetooth" : name.trim();
        } catch (SecurityException error) {
            return "Printer Bluetooth";
        }
    }

    private void printOnWorker(PluginCall call, String address, String text, int copies) {
        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                BluetoothAdapter adapter = getBluetoothAdapter();
                if (adapter == null) throw new IOException("Perangkat ini tidak memiliki Bluetooth.");
                if (!adapter.isEnabled()) throw new IOException("Aktifkan Bluetooth terlebih dahulu.");

                BluetoothDevice device = adapter.getRemoteDevice(address);
                socket = connectToPrinter(device);
                OutputStream output = socket.getOutputStream();
                byte[] initialize = new byte[] { 0x1B, 0x40 };
                byte[] feedPaper = new byte[] { 0x1B, 0x64, 0x03 };
                byte[] receipt = text.getBytes(StandardCharsets.UTF_8);
                for (int copy = 0; copy < copies; copy++) {
                    output.write(initialize);
                    output.write(receipt);
                    output.write('\n');
                    output.write(feedPaper);
                    output.flush();
                }
                call.resolve();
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
