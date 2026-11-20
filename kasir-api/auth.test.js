const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const requireKasir = require("./auth");

const originalFetch = global.fetch;
const originalUrl = process.env.SUPABASE_URL;
const originalKey = process.env.SUPABASE_ANON_KEY;

afterEach(() => {
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = originalKey;
});

function runMiddleware(authorization, user) {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "test-publishable-key";
    global.fetch = async (url, options) => {
        assert.equal(url, "https://example.supabase.co/auth/v1/user");
        assert.equal(options.headers.Authorization, "Bearer valid-token");
        return {
            ok: true,
            status: 200,
            json: async () => user
        };
    };

    const result = { status: 200, body: null, nextCalled: false };
    const req = { headers: { authorization } };
    const res = {
        status(status) {
            result.status = status;
            return this;
        },
        json(body) {
            result.body = body;
            return this;
        }
    };
    return Promise.resolve(requireKasir(req, res, () => {
        result.nextCalled = true;
    })).then(() => result);
}

test("allows a verified Kasir session", async () => {
    const result = await runMiddleware("Bearer valid-token", {
        id: "user-1",
        app_metadata: { role: "Kasir" }
    });
    assert.equal(result.nextCalled, true);
    assert.equal(result.status, 200);
});

test("rejects a verified session with a different role", async () => {
    const result = await runMiddleware("Bearer valid-token", {
        id: "user-2",
        app_metadata: { role: "waiter" }
    });
    assert.equal(result.nextCalled, false);
    assert.equal(result.status, 403);
});

test("rejects requests without a bearer token", async () => {
    const result = await runMiddleware("", {
        id: "user-3",
        app_metadata: { role: "Kasir" }
    });
    assert.equal(result.nextCalled, false);
    assert.equal(result.status, 401);
});
