import assert from "node:assert/strict";
import { test } from "node:test";
import { printWebSerialBytes } from "../src/bluetoothPrinter.js";

function setWebSerialBrowserGlobals() {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { isSecureContext: true }
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serial: {} }
  });
  return () => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else delete globalThis.window;
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  };
}

test("Web Serial printer writes ESC/POS bytes in ordered chunks and closes the port", async () => {
  const restoreGlobals = setWebSerialBrowserGlobals();
  const chunks = [];
  let openedWith = null;
  let released = false;
  let closed = false;
  const port = {
    async open(options) {
      openedWith = options;
    },
    writable: {
      getWriter() {
        return {
          async write(chunk) {
            chunks.push(Array.from(chunk));
          },
          releaseLock() {
            released = true;
          }
        };
      }
    },
    async close() {
      closed = true;
    }
  };

  try {
    await printWebSerialBytes(port, Uint8Array.from({ length: 513 }, (_, index) => index % 256));
  } finally {
    restoreGlobals();
  }

  assert.deepEqual(openedWith, { baudRate: 9600 });
  assert.deepEqual(chunks.map(chunk => chunk.length), [512, 1]);
  assert.deepEqual(chunks.flat(), Array.from({ length: 513 }, (_, index) => index % 256));
  assert.equal(released, true);
  assert.equal(closed, true);
});
