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

const validRoles = ["admin", "superadmin", "waiter", "kitchen", "barista", "tester", "Kasir"];

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isAccountActive(user: {
  app_metadata?: Record<string, unknown>;
  banned_until?: string;
}): boolean {
  return user.app_metadata?.account_status !== "inactive" &&
    !(user.banned_until && Date.parse(user.banned_until) > Date.now());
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

  async function countOtherActiveSuperadmins(excludedUserId: string): Promise<{
    count: number;
    error?: string;
  }> {
    let count = 0;
    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to verify active superadmin count:", error.message);
        return { count, error: "Tidak dapat memeriksa akun Superadmin aktif." };
      }
      count += data.users.filter((user) =>
        user.id !== excludedUserId &&
        String(user.app_metadata?.role || "").toLowerCase() === "superadmin" &&
        isAccountActive(user)
      ).length;
      if (data.users.length < perPage) break;
    }
    return { count };
  }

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

  if (!callerIsAdmin) {
    return jsonResponse({ error: "Aksi ini hanya tersedia untuk Admin atau Superadmin." }, 403);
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

      const visibleUsers = callerIsSuperadmin
        ? data.users
        : data.users.filter((user) =>
          String(user.app_metadata?.role || "").toLowerCase() !== "superadmin"
        );
      users.push(...visibleUsers.map((user) => {
        const metadataName = user.user_metadata?.full_name ?? user.user_metadata?.name;
        const metadataPhone = user.user_metadata?.phone;
        return {
          id: user.id,
          email: user.email ?? "",
          phone: typeof metadataPhone === "string" && metadataPhone.trim()
            ? metadataPhone.trim()
            : user.phone || "",
          display_name: typeof metadataName === "string" ? metadataName.trim() : "",
          role: validRoles.includes(user.app_metadata?.role)
            ? user.app_metadata.role
            : "waiter",
          status: isAccountActive(user) ? "active" : "inactive",
          created_at: user.created_at,
        };
      }));

      if (data.users.length < perPage) break;
    }

    return jsonResponse({ users });
  }

  if (payload.action === "create_user") {
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    const phone = typeof payload.phone === "string" ? payload.phone.trim() : "";
    const displayName = typeof payload.displayName === "string" ? payload.displayName.trim() : "";
    const role = payload.role;

    if (!isValidEmail(email) || password.length < 6 || phone.length > 40 ||
      displayName.length > 100 || typeof role !== "string" || !validRoles.includes(role)) {
      return jsonResponse({ error: "Email, role, atau detail akun tidak valid. Password minimal 6 karakter." }, 400);
    }
    if (role.toLowerCase() === "superadmin" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Admin tidak dapat membuat akun Superadmin." }, 403);
    }

    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role, account_status: "active" },
      user_metadata: { full_name: displayName, phone },
    });
    if (error || !data.user) {
      console.error("Failed to create managed user:", error?.message || "User creation returned no user.");
      return jsonResponse({ error: "Gagal membuat akun. Pastikan email belum digunakan dan data akun valid." }, 400);
    }

    return jsonResponse({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email ?? email,
        phone,
        display_name: displayName,
        role,
        status: "active",
        created_at: data.user.created_at,
      },
    }, 201);
  }

  if (payload.action === "update_user") {
    const userId = payload.userId;
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    const phone = typeof payload.phone === "string" ? payload.phone.trim() : "";
    const displayName = typeof payload.displayName === "string" ? payload.displayName.trim() : "";
    const role = payload.role;
    const status = payload.status;

    if (!isUuid(userId) || !isValidEmail(email) || (password.length > 0 && password.length < 6) ||
      phone.length > 40 || displayName.length > 100 || typeof role !== "string" || !validRoles.includes(role) ||
      (status !== undefined && status !== "active" && status !== "inactive")) {
      return jsonResponse({ error: "Email, role, atau detail akun tidak valid. Password baru minimal 6 karakter." }, 400);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (!callerIsSuperadmin && (targetRole === "superadmin" || role.toLowerCase() === "superadmin")) {
      return jsonResponse({ error: "Admin tidak dapat melihat atau mengubah akun Superadmin." }, 403);
    }
    const targetWasPrivileged = targetRole === "admin" || targetRole === "superadmin";
    if (userId === caller.id && status === "inactive") {
      return jsonResponse({ error: "Akun Superadmin yang sedang digunakan tidak dapat dinonaktifkan." }, 409);
    }
    if (status === "inactive" && targetRole === "superadmin") {
      const activeSuperadmins = await countOtherActiveSuperadmins(userId);
      if (activeSuperadmins.error) {
        return jsonResponse({ error: activeSuperadmins.error }, 500);
      }
      if (activeSuperadmins.count === 0) {
        return jsonResponse({ error: "Superadmin aktif terakhir tidak dapat dinonaktifkan." }, 409);
      }
    }
    if (targetWasPrivileged && !["admin", "superadmin"].includes(role.toLowerCase())) {
      const perPage = 1000;
      let privilegedCount = 0;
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

    const existingMetadata = isRecord(targetData.user.user_metadata) ? targetData.user.user_metadata : {};
    const existingAppMetadata = isRecord(targetData.user.app_metadata) ? targetData.user.app_metadata : {};
    const { error } = await adminClient.auth.admin.updateUserById(userId, {
      email,
      email_confirm: true,
      ...(password ? { password } : {}),
      ...(status === undefined ? {} : {
        ban_duration: status === "inactive" ? "876000h" : "none",
      }),
      app_metadata: {
        ...existingAppMetadata,
        role,
        ...(status === undefined ? {} : { account_status: status }),
      },
      user_metadata: { ...existingMetadata, full_name: displayName, phone },
    });
    if (error) {
      console.error("Failed to update managed user:", error.message);
      return jsonResponse({ error: "Gagal menyimpan perubahan akun. Periksa email dan data yang dimasukkan." }, 400);
    }

    return jsonResponse({ success: true, userId, role, ...(status === undefined ? {} : { status }) });
  }

  if (payload.action === "set_user_status") {
    const userId = payload.userId;
    const status = payload.status;
    if (!isUuid(userId) || (status !== "active" && status !== "inactive")) {
      return jsonResponse({ error: "ID akun atau status tidak valid." }, 400);
    }
    if (userId === caller.id && status === "inactive") {
      return jsonResponse({ error: "Akun Superadmin yang sedang digunakan tidak dapat dinonaktifkan." }, 409);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (!callerIsSuperadmin && targetRole === "superadmin") {
      return jsonResponse({ error: "Admin tidak dapat mengubah status akun Superadmin." }, 403);
    }
    if (status === "inactive" && targetRole === "superadmin") {
      const activeSuperadmins = await countOtherActiveSuperadmins(userId);
      if (activeSuperadmins.error) {
        return jsonResponse({ error: activeSuperadmins.error }, 500);
      }
      if (activeSuperadmins.count === 0) {
        return jsonResponse({ error: "Superadmin aktif terakhir tidak dapat dinonaktifkan." }, 409);
      }
    }

    const existingAppMetadata = isRecord(targetData.user.app_metadata) ? targetData.user.app_metadata : {};
    const { error } = await adminClient.auth.admin.updateUserById(userId, {
      ban_duration: status === "inactive" ? "876000h" : "none",
      app_metadata: { ...existingAppMetadata, account_status: status },
    });
    if (error) {
      console.error("Failed to update account status:", error.message);
      return jsonResponse({ error: "Gagal mengubah status akun." }, 500);
    }

    return jsonResponse({ success: true, userId, status });
  }

  if (payload.action === "delete_user") {
    const userId = payload.userId;
    if (!isUuid(userId)) {
      return jsonResponse({ error: "ID akun tidak valid." }, 400);
    }
    if (userId === caller.id) {
      return jsonResponse({ error: "Akun Superadmin yang sedang digunakan tidak dapat dihapus." }, 409);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (!callerIsSuperadmin && targetRole === "superadmin") {
      return jsonResponse({ error: "Admin tidak dapat menghapus akun Superadmin." }, 403);
    }
    if (targetRole === "superadmin") {
      const activeSuperadmins = await countOtherActiveSuperadmins(userId);
      if (activeSuperadmins.error) {
        return jsonResponse({ error: activeSuperadmins.error }, 500);
      }
      if (activeSuperadmins.count === 0) {
        return jsonResponse({ error: "Superadmin aktif terakhir tidak dapat dihapus." }, 409);
      }
    }

    const { error } = await adminClient.auth.admin.deleteUser(userId, false);
    if (error) {
      console.error("Failed to permanently delete managed user:", error.message);
      return jsonResponse({ error: "Gagal menghapus akun secara permanen." }, 500);
    }

    return jsonResponse({ success: true, userId });
  }

  if (payload.action === "set_role") {
    const userId = payload.userId;
    const role = payload.role;

    if (
      !isUuid(userId) ||
      typeof role !== "string" ||
      !validRoles.includes(role)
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
