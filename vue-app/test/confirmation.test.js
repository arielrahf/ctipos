import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeConfirmation,
  requestConfirmation,
  resolveConfirmation
} from "../src/domain/confirmation.js";

test("confirmation dialog exposes options and resolves the selected action", async () => {
  const result = requestConfirmation("Hapus order?", {
    confirmLabel: "Hapus order",
    tone: "danger"
  });

  assert.equal(activeConfirmation.value.message, "Hapus order?");
  assert.equal(activeConfirmation.value.confirmLabel, "Hapus order");
  assert.equal(activeConfirmation.value.tone, "danger");

  resolveConfirmation(true);

  assert.equal(await result, true);
  assert.equal(activeConfirmation.value, null);
});

test("opening another confirmation cancels the previous request", async () => {
  const firstResult = requestConfirmation("Pertama?");
  const secondResult = requestConfirmation("Kedua?");

  assert.equal(await firstResult, false);
  assert.equal(activeConfirmation.value.message, "Kedua?");

  resolveConfirmation(false);
  assert.equal(await secondResult, false);
  assert.equal(activeConfirmation.value, null);
});
