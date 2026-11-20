async function requireKasir(req, res, next) {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
        console.error("Kasir API Supabase authentication is not configured.");
        return res.status(503).json({
            success: false,
            message: "Autentikasi API Kasir belum dikonfigurasi"
        });
    }

    const authorization = req.headers.authorization || "";
    const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!accessToken) {
        return res.status(401).json({
            success: false,
            message: "Sesi login diperlukan"
        });
    }

    try {
        const response = await fetch(
            `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`,
            {
                headers: {
                    apikey: supabaseAnonKey,
                    Authorization: `Bearer ${accessToken}`
                }
            }
        );
        if (response.status === 401 || response.status === 403) {
            return res.status(401).json({
                success: false,
                message: "Sesi login tidak valid atau sudah kedaluwarsa"
            });
        }
        if (!response.ok) {
            console.error(`Supabase auth check failed with HTTP ${response.status}.`);
            return res.status(503).json({
                success: false,
                message: "Tidak dapat memverifikasi sesi login"
            });
        }

        const user = await response.json();
        if (!user?.id) {
            return res.status(401).json({
                success: false,
                message: "Sesi login tidak valid atau sudah kedaluwarsa"
            });
        }
        if (user.app_metadata?.role !== "Kasir") {
            return res.status(403).json({
                success: false,
                message: "Akses hanya tersedia untuk role Kasir"
            });
        }

        req.authUser = user;
        return next();
    } catch (error) {
        console.error("Supabase auth verification failed:", error.message);
        return res.status(503).json({
            success: false,
            message: "Tidak dapat memverifikasi sesi login"
        });
    }
}

module.exports = requireKasir;
