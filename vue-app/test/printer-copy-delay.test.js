import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDefaultPrinterCopyDelays,
  getPrinterCopyDelaySeconds,
  isValidPrinterCopyDelays,
  normalizePrinterCopyDelays
} from "../src/domain/printerCopyDelay.js";

test("legacy delay settings migrate to independent settings for each receipt type", () => {
  const delays = normalizePrinterCopyDelays({
    copyDelayEnabled: true,
    copyDelaySeconds: 5
  });

  assert.deepEqual(Object.values(delays), Array(4).fill({ enabled: true, seconds: 5 }));
});

test("receipt delay settings preserve independent enable states and durations", () => {
  const copyDelays = {
    ...createDefaultPrinterCopyDelays(),
    customer: { enabled: true, seconds: 5 },
    crew: { enabled: false, seconds: 3 },
    refund: { enabled: true, seconds: 8 },
    shift: { enabled: false, seconds: 2 }
  };

  assert.equal(isValidPrinterCopyDelays(copyDelays), true);
  assert.equal(getPrinterCopyDelaySeconds({ copyDelays }, "customer"), 5);
  assert.equal(getPrinterCopyDelaySeconds({ copyDelays }, "crew"), 0);
  assert.equal(getPrinterCopyDelaySeconds({ copyDelays }, "refund"), 8);
  assert.equal(getPrinterCopyDelaySeconds({ copyDelays }, "shift"), 0);
});

test("new per-receipt delay settings take precedence over a legacy enabled delay", () => {
  const delays = normalizePrinterCopyDelays({
    copyDelayEnabled: true,
    copyDelaySeconds: 5,
    copyDelays: {
      customer: { enabled: false, seconds: 4 },
      crew: { enabled: true, seconds: 7 }
    }
  });

  assert.deepEqual(delays.customer, { enabled: false, seconds: 4 });
  assert.deepEqual(delays.crew, { enabled: true, seconds: 7 });
  assert.deepEqual(delays.refund, { enabled: true, seconds: 5 });
});
