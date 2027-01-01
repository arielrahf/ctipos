import assert from "node:assert/strict";
import { test } from "node:test";
import { activeToast, showToast } from "../src/domain/toast.js";

test("toast replaces current message and dismisses automatically", () => {
  const previousWindow = globalThis.window;
  const timers = new Map();
  const clearedTimers = [];
  let nextTimerId = 0;
  globalThis.window = {
    setTimeout(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      clearedTimers.push(id);
      timers.delete(id);
    }
  };

  try {
    showToast("Saved", "success");
    const firstTimerId = nextTimerId;
    showToast("Save failed");

    assert.deepEqual(clearedTimers, [firstTimerId]);
    assert.equal(activeToast.value.message, "Save failed");
    assert.equal(activeToast.value.type, "error");
    assert.equal(timers.get(nextTimerId).delay, 3200);

    timers.get(nextTimerId).callback();
    assert.equal(activeToast.value, null);
  } finally {
    activeToast.value = null;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
