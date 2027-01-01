const NETWORK_ERROR_PATTERN =
  /failed to fetch|fetch failed|networkerror|network error|network request failed|load failed|err_internet_disconnected|err_name_not_resolved|econnrefused|enotfound|timed?\s*out|timeout/i;
const SUPABASE_PROJECT_URL_PATTERN =
  /(?:https?:\/\/)?[\w-]+\.supabase\.(?:co|com)\b/i;

export function getAuthErrorMessage(error) {
  const message = String(error?.message || error || "").trim();
  if (/invalid login credentials/i.test(message)) {
    return "Email atau kata sandi tidak sesuai. Periksa kembali lalu coba lagi.";
  }
  if (NETWORK_ERROR_PATTERN.test(message) || SUPABASE_PROJECT_URL_PATTERN.test(message)) {
    return "Layanan login tidak dapat dihubungi. Periksa koneksi internet Anda, lalu coba lagi.";
  }
  return message || "Terjadi kendala saat memproses login. Silakan coba lagi.";
}
