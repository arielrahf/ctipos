import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Required Supabase environment variables are missing.");
    return jsonResponse({ error: "Backend belum dikonfigurasi dengan lengkap." }, 500);
  }

  const authorization = request.headers.get("Authorization") || "";
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) {
    return jsonResponse({ error: "Sesi login diperlukan." }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  if (authError || !authData.user) {
    return jsonResponse({ error: "Sesi login tidak valid atau sudah kedaluwarsa." }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!isRecord(body)) {
      return jsonResponse({ error: "Format request tidak valid." }, 400);
    }
    payload = body;
  } catch {
    return jsonResponse({ error: "Body request harus berupa JSON yang valid." }, 400);
  }

  const caller = authData.user;
  const callerRole = String(caller.app_metadata?.role || "").toLowerCase();
  const callerIsSuperadmin = callerRole === "superadmin";
  const callerIsAdmin = callerRole === "admin" || callerIsSuperadmin;

  if (payload.action === "bootstrap_status") {
    const bootstrapUserId = Deno.env.get("BOOTSTRAP_ADMIN_USER_ID");
    if (!bootstrapUserId || caller.id !== bootstrapUserId || callerIsAdmin) {
      return jsonResponse({ available: false });
    }

    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to check bootstrap status:", error.message);
        return jsonResponse({ error: "Tidak dapat memeriksa status aktivasi admin." }, 500);
      }

      const existingAdmin = data.users.some((user) =>
        ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
      );
      if (existingAdmin) {
        return jsonResponse({ available: false });
      }
      if (data.users.length < perPage) break;
    }

    return jsonResponse({ available: true });
  }

  if (payload.action === "bootstrap") {
    const bootstrapUserId = Deno.env.get("BOOTSTRAP_ADMIN_USER_ID");
    if (!bootstrapUserId) {
      return jsonResponse({ error: "Bootstrap admin belum dikonfigurasi." }, 403);
    }
    if (caller.id !== bootstrapUserId) {
      return jsonResponse({ error: "Akun ini tidak diizinkan menjadi admin pertama." }, 403);
    }

    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to check existing admins:", error.message);
        return jsonResponse({ error: "Tidak dapat memeriksa akun admin yang sudah ada." }, 500);
      }

      const existingAdmin = data.users.some((user) =>
        ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
      );
      if (existingAdmin) {
        return jsonResponse({ error: "Admin sudah tersedia; bootstrap pertama ditutup." }, 409);
      }
      if (data.users.length < perPage) break;
    }

    const { error } = await adminClient.auth.admin.updateUserById(caller.id, {
      app_metadata: { ...caller.app_metadata, role: "admin" },
    });
    if (error) {
      console.error("Failed to bootstrap admin:", error.message);
      return jsonResponse({ error: "Gagal mengaktifkan role admin." }, 500);
    }

    return jsonResponse({ success: true, role: "admin" });
  }

  if (!callerIsSuperadmin) {
    return jsonResponse({ error: "Aksi ini hanya tersedia untuk Superadmin." }, 403);
  }

  if (payload.action === "list_users") {
    const users: Array<Record<string, unknown>> = [];
    const perPage = 1000;

    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to list users:", error.message);
        return jsonResponse({ error: "Gagal memuat daftar akun." }, 500);
      }

      users.push(...data.users.map((user) => {
        const metadataName = user.user_metadata?.full_name || user.user_metadata?.name;
        return {
          id: user.id,
          email: user.email ?? "",
          display_name: typeof metadataName === "string" ? metadataName.trim() : "",
          role: ["admin", "superadmin", "waiter", "kitchen", "barista", "tester", "Kasir"].includes(user.app_metadata?.role)
            ? user.app_metadata.role
            : "waiter",
          created_at: user.created_at,
        };
      }));

      if (data.users.length < perPage) break;
    }

    return jsonResponse({ users });
  }

  if (payload.action === "set_role") {
    const userId = payload.userId;
    const role = payload.role;

    if (
      !isUuid(userId) ||
      typeof role !== "string" ||
      !["admin", "superadmin", "waiter", "kitchen", "barista", "tester", "Kasir"].includes(role)
    ) {
      return jsonResponse({ error: "ID akun atau role tidak valid." }, 400);
    }
    if (role === "superadmin" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat memberikan role Superadmin." }, 403);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    const targetWasPrivileged = targetRole === "admin" || targetRole === "superadmin";
    if (targetRole === "superadmin" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah role akun Superadmin." }, 403);
    }
    if (targetWasPrivileged && !["admin", "superadmin"].includes(role)) {
      let privilegedCount = 0;
      const perPage = 1000;

      for (let page = 1; ; page += 1) {
        const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
        if (error) {
          console.error("Failed to verify privileged user count:", error.message);
          return jsonResponse({ error: "Tidak dapat memeriksa jumlah akun istimewa." }, 500);
        }

        privilegedCount += data.users.filter((user) =>
          ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
        ).length;
        if (data.users.length < perPage) break;
      }

      if (privilegedCount <= 1) {
        return jsonResponse({ error: "Akun Admin/Superadmin terakhir tidak dapat diturunkan rolenya." }, 409);
      }
    }

    const { error } = await adminClient.auth.admin.updateUserById(userId, {
      app_metadata: { ...targetData.user.app_metadata, role },
    });
    if (error) {
      console.error("Failed to update user role:", error.message);
      return jsonResponse({ error: "Gagal mengubah role akun." }, 500);
    }

    return jsonResponse({ success: true, userId, role });
  }

  return jsonResponse({ error: "Aksi tidak dikenali." }, 400);
});
