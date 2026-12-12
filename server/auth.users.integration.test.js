const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const TEST_SECRET = "stockai-user-creation-integration-test-secret";
process.env.JWT_SECRET = TEST_SECRET;

const createdUsers = [];
const queries = [];

const mockUsers = [
    { id: 1, email: "admin@test.com", role: "ADMIN", is_active: 1 },
    { id: 2, email: "user@test.com", role: "USER", is_active: 1 },
    { id: 3, email: "inactive@test.com", role: "USER", is_active: 0 }
];

const mockPool = {
    async execute(sql, params = []) {
        const normalized = sql.replace(/\s+/g, " ").trim();
        queries.push({ sql: normalized, params });

        if (normalized.startsWith("SELECT id, email, role, is_active") && normalized.includes("WHERE id = ?")) {
            const user = mockUsers.find(
                item => String(item.id) === String(params[0])
            );
            return [user ? [{ ...user }] : [], []];
        }

        if (normalized.startsWith("SELECT id, email, role, is_active, created_at")) {
            const users = [
                ...mockUsers.filter(item => item.role === "USER"),
                ...createdUsers
            ];
            return [users.map(item => ({ ...item })), []];
        }

        if (normalized.startsWith("SELECT id, email, is_active FROM users")) {
            const user = mockUsers.find(
                item => String(item.id) === String(params[0]) &&
                    item.role === "USER"
            );
            return [user ? [{ ...user }] : [], []];
        }

        if (normalized.startsWith("UPDATE users SET is_active")) {
            const user = mockUsers.find(
                item => String(item.id) === String(params[1]) &&
                    item.role === "USER"
            );
            if (user) user.is_active = params[0];
            return [{ affectedRows: user ? 1 : 0 }, []];
        }

        if (normalized.startsWith("SELECT id FROM users WHERE email")) {
            const exists =
                params[0] === "taken@test.com" ||
                createdUsers.some(item => item.email === params[0]);

            return [exists ? [{ id: 99 }] : [], []];
        }

        if (normalized.startsWith("INSERT INTO users")) {
            const [email, passwordHash] = params;
            const record = {
                id: createdUsers.length + 10,
                email,
                password_hash: passwordHash,
                role: "USER",
                is_active: 0
            };

            createdUsers.push(record);
            return [{ insertId: record.id, affectedRows: 1 }, []];
        }

        throw new Error("Unexpected SQL: " + normalized);
    }
};

const dbPath = require.resolve("./db");
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: mockPool
};

const authRouter = require("./auth");

function createToken(userId) {
    return jwt.sign(
        { sub: String(userId) },
        TEST_SECRET,
        {
            expiresIn: "15m",
            issuer: "StockAI",
            audience: "StockAI"
        }
    );
}

async function withServer(callback) {
    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRouter);

    const server = app.listen(0);

    try {
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const address = server.address();
        const baseUrl = `http://127.0.0.1:${address.port}`;

        await callback({
            request: (path, options = {}) =>
                fetch(baseUrl + path, options)
        });
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
}

function adminHeaders() {
    return {
        authorization: `Bearer ${createToken(1)}`,
        "content-type": "application/json"
    };
}

test("ADMIN can create an inactive USER account with a hashed password", async () => {
    createdUsers.length = 0;

    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users", {
            method: "POST",
            headers: adminHeaders(),
            body: JSON.stringify({
                email: " NewUser@Test.com ",
                password: "SecurePassword123"
            })
        });

        const body = await response.json();

        assert.equal(response.status, 201);
        assert.equal(body.user.email, "newuser@test.com");
        assert.equal(body.user.role, "USER");
        assert.equal(body.user.is_active, false);

        assert.equal(createdUsers.length, 1);
        assert.equal(createdUsers[0].role, "USER");
        assert.equal(createdUsers[0].is_active, 0);
        assert.notEqual(
            createdUsers[0].password_hash,
            "SecurePassword123"
        );
        assert.equal(
            await bcrypt.compare(
                "SecurePassword123",
                createdUsers[0].password_hash
            ),
            true
        );
    });
});

test("USER cannot create another account", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users", {
            method: "POST",
            headers: {
                authorization: `Bearer ${createToken(2)}`,
                "content-type": "application/json"
            },
            body: JSON.stringify({
                email: "blocked@test.com",
                password: "SecurePassword123"
            })
        });

        assert.equal(response.status, 403);
    });

    assert.equal(createdUsers.length, 1);
});

test("Unauthenticated account creation is rejected", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                email: "blocked@test.com",
                password: "SecurePassword123"
            })
        });

        assert.equal(response.status, 401);
    });
});

test("Invalid email and short password are rejected", async () => {
    await withServer(async ({ request }) => {
        const invalidEmail = await request("/api/auth/users", {
            method: "POST",
            headers: adminHeaders(),
            body: JSON.stringify({
                email: "not-an-email",
                password: "SecurePassword123"
            })
        });

        assert.equal(invalidEmail.status, 400);

        const shortPassword = await request("/api/auth/users", {
            method: "POST",
            headers: adminHeaders(),
            body: JSON.stringify({
                email: "valid@test.com",
                password: "short"
            })
        });

        assert.equal(shortPassword.status, 400);
    });

    assert.equal(createdUsers.length, 1);
});

test("Duplicate email is rejected without inserting another account", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users", {
            method: "POST",
            headers: adminHeaders(),
            body: JSON.stringify({
                email: "taken@test.com",
                password: "SecurePassword123"
            })
        });

        assert.equal(response.status, 409);
    });

    assert.equal(createdUsers.length, 1);
});
test("ADMIN can list USER accounts without exposing ADMIN accounts", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users", {
            headers: adminHeaders()
        });

        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.success, true);
        assert.ok(body.users.length >= 2);
        assert.ok(body.users.every(user => user.role === "USER"));
        assert.ok(body.users.some(user => user.email === "inactive@test.com"));
        assert.ok(!body.users.some(user => user.email === "admin@test.com"));
    });
});

test("USER cannot list user accounts", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users", {
            headers: {
                authorization: `Bearer ${createToken(2)}`
            }
        });

        assert.equal(response.status, 403);
    });
});

test("Unauthenticated account listing is rejected", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users");
        assert.equal(response.status, 401);
    });
});

test("ADMIN can activate an inactive USER account", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users/3/status", {
            method: "PATCH",
            headers: adminHeaders(),
            body: JSON.stringify({ is_active: true })
        });

        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.user.email, "inactive@test.com");
        assert.equal(body.user.is_active, true);
        assert.equal(mockUsers.find(user => user.id === 3).is_active, 1);
    });
});

test("ADMIN can deactivate an active USER account", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users/3/status", {
            method: "PATCH",
            headers: adminHeaders(),
            body: JSON.stringify({ is_active: false })
        });

        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.user.is_active, false);
        assert.equal(mockUsers.find(user => user.id === 3).is_active, 0);
    });
});

test("USER cannot change another account status", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users/3/status", {
            method: "PATCH",
            headers: {
                authorization: `Bearer ${createToken(2)}`,
                "content-type": "application/json"
            },
            body: JSON.stringify({ is_active: true })
        });

        assert.equal(response.status, 403);
    });
});

test("Unauthenticated account status update is rejected", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users/3/status", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ is_active: true })
        });

        assert.equal(response.status, 401);
    });
});

test("Invalid user IDs and non-boolean status values are rejected", async () => {
    await withServer(async ({ request }) => {
        const invalidId = await request("/api/auth/users/0/status", {
            method: "PATCH",
            headers: adminHeaders(),
            body: JSON.stringify({ is_active: true })
        });

        const invalidStatus = await request("/api/auth/users/3/status", {
            method: "PATCH",
            headers: adminHeaders(),
            body: JSON.stringify({ is_active: "true" })
        });

        assert.equal(invalidId.status, 400);
        assert.equal(invalidStatus.status, 400);
    });
});

test("ADMIN account cannot be modified through USER status route", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users/1/status", {
            method: "PATCH",
            headers: adminHeaders(),
            body: JSON.stringify({ is_active: false })
        });

        assert.equal(response.status, 404);
        assert.equal(mockUsers.find(user => user.id === 1).is_active, 1);
    });
});

test("Unknown USER account returns 404", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/auth/users/999/status", {
            method: "PATCH",
            headers: adminHeaders(),
            body: JSON.stringify({ is_active: true })
        });

        assert.equal(response.status, 404);
    });
});