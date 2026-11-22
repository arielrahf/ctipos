import { Capacitor, registerPlugin } from "@capacitor/core";

const BluetoothPrinter = registerPlugin("BluetoothPrinter");

export function supportsBluetoothPrinting() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

function assertAndroidPrinterSupport() {
  if (!supportsBluetoothPrinting()) {
    throw new Error("Cetak Bluetooth hanya tersedia di aplikasi Android KoPinisi Hub.");
  }
}

export async function listPairedPrinters() {
  assertAndroidPrinterSupport();
  const result = await BluetoothPrinter.listPairedDevices();
  return Array.isArray(result?.devices) ? result.devices : [];
}

export async function scanBluetoothPrinters() {
  assertAndroidPrinterSupport();
  const result = await BluetoothPrinter.scanForDevices();
  return Array.isArray(result?.devices) ? result.devices : [];
}

export async function pairBluetoothPrinter(address) {
  assertAndroidPrinterSupport();
  if (!address) throw new Error("Pilih perangkat Bluetooth terlebih dahulu.");
  return BluetoothPrinter.pairDevice({ address });
}

export async function openBluetoothSettings() {
  assertAndroidPrinterSupport();
  await BluetoothPrinter.openBluetoothSettings();
}

export async function printBluetoothText(address, text, copies = 1) {
  assertAndroidPrinterSupport();
  if (!address) throw new Error("Pilih printer Bluetooth terlebih dahulu.");
  if (!String(text || "").trim()) throw new Error("Isi nota kosong.");
  if (!Number.isInteger(copies) || copies < 1 || copies > 5) {
    throw new Error("Jumlah cetak harus antara 1 sampai 5.");
  }
  return BluetoothPrinter.printText({ address, text, copies });
}
