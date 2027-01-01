import { Capacitor, registerPlugin } from "@capacitor/core";

const ScreenOrientation = registerPlugin("ScreenOrientation");

export async function setCashierLandscapeLock(locked) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;

  if (locked) {
    await ScreenOrientation.lockCashierLandscape();
  } else {
    await ScreenOrientation.unlockOrientation();
  }
}
