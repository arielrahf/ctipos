import QRCode from "qrcode";

export function isValidReceiptQrUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value.trim());
    return ["http:", "https:"].includes(url.protocol) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password;
  } catch {
    return false;
  }
}

export function generateReceiptQrDataUrl(value) {
  const url = typeof value === "string" ? value.trim() : "";
  if (!isValidReceiptQrUrl(url)) {
    throw new Error("URL QR harus berupa tautan HTTP atau HTTPS yang valid.");
  }
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 256
  });
}
