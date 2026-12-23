import test from "node:test";
import assert from "node:assert/strict";
import { getAuthErrorMessage } from "../src/domain/authErrors.js";

test("offline auth errors show a professional message without the Supabase project URL", () => {
  const message = getAuthErrorMessage({
    message: "Failed to fetch https://kopinisiinisa.supabase.com/auth/v1/token"
  });

  assert.equal(
    message,
    "Layanan login tidak dapat dihubungi. Periksa koneksi internet Anda, lalu coba lagi."
  );
  assert.doesNotMatch(message, /supabase\.com/i);
});

test("Supabase project URLs are not shown to users even without a fetch error phrase", () => {
  assert.equal(
    getAuthErrorMessage({
      message: "Request failed at https://kopinisiinisa.supabase.co/auth/v1/token"
    }),
    "Layanan login tidak dapat dihubungi. Periksa koneksi internet Anda, lalu coba lagi."
  );
});

test("invalid credentials do not reveal whether an account exists", () => {
  assert.equal(
    getAuthErrorMessage({ message: "Invalid login credentials" }),
    "Email atau kata sandi tidak sesuai. Periksa kembali lalu coba lagi."
  );
});

test("other authentication errors remain visible for diagnosis", () => {
  assert.equal(
    getAuthErrorMessage({ message: "Email not confirmed" }),
    "Email not confirmed"
  );
});
