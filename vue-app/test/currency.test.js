import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRupiah, setOutletCurrencyCode } from "../src/domain/currency.js";
import { setLanguage } from "../src/domain/language.js";

test("Rupiah keeps the Rp symbol in both languages and localizes the number", () => {
  setLanguage("id");
  assert.equal(formatRupiah(125000), "Rp 125.000");

  setLanguage("en");
  assert.equal(formatRupiah(125000), "Rp 125,000");

  setLanguage("id");
});

test("Outlet currency setting changes the displayed currency without changing the amount", () => {
  setLanguage("id");
  setOutletCurrencyCode("USD");
  assert.equal(formatRupiah(125000), "US$125.000");
  setOutletCurrencyCode("IDR");
});
