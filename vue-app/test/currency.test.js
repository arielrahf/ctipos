import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRupiah } from "../src/domain/currency.js";
import { setLanguage } from "../src/domain/language.js";

test("Rupiah keeps the Rp symbol in both languages and localizes the number", () => {
  setLanguage("id");
  assert.equal(formatRupiah(125000), "Rp 125.000");

  setLanguage("en");
  assert.equal(formatRupiah(125000), "Rp 125,000");

  setLanguage("id");
});
