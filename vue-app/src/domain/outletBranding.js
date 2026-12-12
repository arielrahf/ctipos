import { normalizeReceiptLayouts } from "./receiptLayouts.js";

export const LEGACY_OUTLET_BRANDING = Object.freeze({
  name: "KoPinisi Coffee & Eatery",
  tagline: "Ruang Kerja Tim KoPinisi",
  address: "Jl. Bonjotan 2, Sardonoharjo, Ngaglik, Kab. Sleman",
  phone: "+62 815-1842-000",
  wifi: "bugis510",
  instagram: "kopinisijogja",
  footer: "Terima kasih"
});

export function normalizeOutletBranding(value, outletName = "") {
  const branding = value && typeof value === "object" ? value : {};
  const legacyOutlet = String(outletName).trim().toLocaleLowerCase("id-ID") ===
    LEGACY_OUTLET_BRANDING.name.toLocaleLowerCase("id-ID");
  const defaultValue = (key, fallback = "") =>
    Object.hasOwn(branding, key) && typeof branding[key] === "string"
      ? branding[key].trim()
      : fallback;
  const savedQrMode = defaultValue("qrMode");
  const qrTargetUrl = defaultValue("qrTargetUrl");
  const qrImageUrl = defaultValue("qrImageUrl");
  const logoUrl = defaultValue("logoUrl");

  return {
    name: defaultValue("name", String(outletName).trim()) || String(outletName).trim() || "CTI POS",
    tagline: defaultValue("tagline", legacyOutlet ? LEGACY_OUTLET_BRANDING.tagline : ""),
    address: defaultValue("address", legacyOutlet ? LEGACY_OUTLET_BRANDING.address : ""),
    phone: defaultValue("phone", legacyOutlet ? LEGACY_OUTLET_BRANDING.phone : ""),
    wifi: defaultValue("wifi", legacyOutlet ? LEGACY_OUTLET_BRANDING.wifi : ""),
    instagram: defaultValue("instagram", legacyOutlet ? LEGACY_OUTLET_BRANDING.instagram : ""),
    footer: defaultValue("footer", LEGACY_OUTLET_BRANDING.footer),
    logoUrl,
    qrMode: ["default", "image", "url"].includes(savedQrMode)
      ? savedQrMode
      : qrTargetUrl ? "url" : qrImageUrl ? "image" : "default",
    qrTargetUrl,
    qrImageUrl,
    qrCodeUrl: defaultValue("qrCodeUrl"),
    receiptLayouts: normalizeReceiptLayouts(branding.receiptLayouts, logoUrl)
  };
}
