import { Capacitor, registerPlugin } from "@capacitor/core";

const BluetoothPrinter = registerPlugin("BluetoothPrinter");

export function supportsBluetoothPrinting() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export function supportsWebSerialPrinting() {
  return !Capacitor.isNativePlatform() &&
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.serial);
}

export async function requestWebSerialPrinter() {
  if (!supportsWebSerialPrinting()) {
    throw new Error("Cetak printer serial memerlukan Chrome atau Edge pada koneksi aman.");
  }
  return navigator.serial.requestPort();
}

export async function getAuthorizedWebSerialPrinters() {
  if (!supportsWebSerialPrinting()) return [];
  return navigator.serial.getPorts();
}

export async function printWebSerialBytes(port, bytes, copies = 1, copyDelaySeconds = 0) {
  if (!supportsWebSerialPrinting()) {
    throw new Error("Cetak printer serial tidak tersedia pada browser ini.");
  }
  if (!port || typeof port.open !== "function") {
    throw new Error("Pilih printer Bluetooth Classic dari pengaturan Kasir terlebih dahulu.");
  }
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new Error("Data nota untuk printer kosong.");
  }
  if (!Number.isInteger(copies) || copies < 1 || copies > 5) {
    throw new Error("Jumlah cetak harus antara 1 sampai 5.");
  }
  assertCopyDelaySeconds(copyDelaySeconds);

  await port.open({ baudRate: 9600 });
  let writer;
  try {
    writer = port.writable?.getWriter();
    if (!writer) throw new Error("Port serial tidak menyediakan jalur tulis.");
    for (let copyIndex = 0; copyIndex < copies; copyIndex += 1) {
      for (let offset = 0; offset < bytes.length; offset += 512) {
        await writer.write(bytes.subarray(offset, offset + 512));
        if (offset + 512 < bytes.length) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }
      if (copyIndex + 1 < copies && copyDelaySeconds > 0) {
        await new Promise(resolve => setTimeout(resolve, copyDelaySeconds * 1000));
      }
    }
  } finally {
    writer?.releaseLock();
    await port.close();
  }
}

function assertAndroidPrinterSupport() {
  if (!supportsBluetoothPrinting()) {
    throw new Error("Cetak Bluetooth hanya tersedia di aplikasi Android CTI POS.");
  }
}

function assertCopyDelaySeconds(copyDelaySeconds) {
  if (!Number.isInteger(copyDelaySeconds) || copyDelaySeconds < 0 || copyDelaySeconds > 60) {
    throw new Error("Jeda antar cetakan harus antara 0 sampai 60 detik.");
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

export async function printBluetoothText(address, text, copies = 1, copyDelaySeconds = 0) {
  assertAndroidPrinterSupport();
  if (!address) throw new Error("Pilih printer Bluetooth terlebih dahulu.");
  if (!String(text || "").trim()) throw new Error("Isi nota kosong.");
  if (!Number.isInteger(copies) || copies < 1 || copies > 5) {
    throw new Error("Jumlah cetak harus antara 1 sampai 5.");
  }
  assertCopyDelaySeconds(copyDelaySeconds);
  return BluetoothPrinter.printText({ address, text, copies, copyDelaySeconds });
}

export async function printBluetoothBytes(address, bytes, copies = 1, copyDelaySeconds = 0) {
  assertAndroidPrinterSupport();
  if (!address) throw new Error("Pilih printer Bluetooth terlebih dahulu.");
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new Error("Data nota untuk printer kosong.");
  }
  if (!Number.isInteger(copies) || copies < 1 || copies > 5) {
    throw new Error("Jumlah cetak harus antara 1 sampai 5.");
  }
  assertCopyDelaySeconds(copyDelaySeconds);

  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return BluetoothPrinter.printRaw({
    address,
    data: btoa(binary),
    copies,
    copyDelaySeconds
  });
}
