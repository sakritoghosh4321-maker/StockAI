const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const Module = require("node:module");

const originalSecret = process.env.JWT_SECRET;
const TEST_SECRET = "stockai-insurance-test-secret-123456";
process.env.JWT_SECRET = TEST_SECRET;

const ADMIN_ID = 1;
const USER_ID = 2;

let mockRecordStatus;
let mockRecordExists;
let mockDatabaseFailure;
let mockUsers;
let transactionStats;
let auditParams;

function resetMocks() {
    mockRecordStatus = "PENDING";
    mockRecordExists = true;
    mockDatabaseFailure = false;
    auditParams = null;

    mockUsers = {
        [ADMIN_ID]: { id: ADMIN_ID, role: "ADMIN", is_active: 1 },
        [USER_ID]: { id: USER_ID, role: "USER", is_active: 1 }
    };

    transactionStats = {
        connections: 0,
        begins: 0,
        audits: 0,
        updates: 0,
        commits: 0,
        rollbacks: 0,
        releases: 0
    };
}

resetMocks();

const mockPool = {
    async execute(sql, params = []) {
        if (sql.includes("FROM users")) {
            const user = mockUsers[Number(params[0])];
            return [[...(user ? [user] : [])]];
        }

        if (sql.includes("WHERE verification_status = 'PENDING'")) {
            return [[{
                id: 3,
                symbol: "NIACL",
                verificationStatus: "PENDING"
            }]];
        }
        if (sql.includes("FROM company_insurance_fundamentals")) {
            return [[{
                id: 1,
                symbol: "GICRE",
                verificationStatus: "VERIFIED"
            }]];
        }

        throw new Error("Unexpected pool query: " + sql);
    },

    async getConnection() {
        transactionStats.connections++;

        return {
            async beginTransaction() {
                transactionStats.begins++;
            },

            async execute(sql, params = []) {
                if (mockDatabaseFailure) {
                    throw new Error("Simulated database failure");
                }

                if (sql.includes("SELECT id, symbol, verification_status")) {
                    if (!mockRecordExists) {
                        return [[]];
                    }

                    return [[{
                        id: Number(params[0]),
                        symbol: "GICRE",
                        verification_status: mockRecordStatus
                    }]];
                }

                if (sql.includes("INSERT INTO company_insurance_verification_audit")) {
                    transactionStats.audits++;
                    auditParams = [...params];

                    assert.equal(params[0], "1");
                    assert.equal(params[1], String(ADMIN_ID));
                    assert.equal(params[2], "PENDING");

                    return [{ insertId: 701 }];
                }

                if (sql.includes("UPDATE company_insurance_fundamentals")) {
                    transactionStats.updates++;
                    mockRecordStatus = params[0];

                    return [{ affectedRows: 1 }];
                }

                throw new Error("Unexpected connection query: " + sql);
            },

            async commit() {
                transactionStats.commits++;
            },

            async rollback() {
                transactionStats.rollbacks++;
            },

            release() {
                transactionStats.releases++;
            }
        };
    }
};

const routePath = require.resolve("./insurance");
const authMiddlewarePath = require.resolve("./auth-middleware");
const originalLoad = Module._load;

Module._load = function (request, parent, isMain) {
    if (
        parent &&
        (
            parent.filename === routePath ||
            parent.filename === authMiddlewarePath
        ) &&
        request === "./db"
    ) {
        return mockPool;
    }

    return originalLoad.call(this, request, parent, isMain);
};

delete require.cache[authMiddlewarePath];
delete require.cache[routePath];

const router = require("./insurance");

Module._load = originalLoad;

function createResponse() {
    return {
        statusCode: 200,
        body: null,

        status(code) {
            this.statusCode = code;
            return this;
        },

        json(data) {
            this.body = data;
            return this;
        }
    };
}

function createToken(userId) {
    return jwt.sign({}, TEST_SECRET, {
        subject: String(userId),
        expiresIn: "10m",
        issuer: "StockAI",
        audience: "StockAI"
    });
}

function findRoute(method, routePath) {
    const layer = router.stack.find(
        item => item.route &&
            item.route.path === routePath &&
            item.route.methods[method.toLowerCase()]
    );

    assert.ok(layer, `Route not found: ${method} ${routePath}`);
    return layer.route.stack.map(item => item.handle);
}

async function callPatchRoute(id, body, token) {
    const handlers = findRoute("PATCH", "/:id/verification");
    const res = createResponse();

    const req = {
        params: { id },
        body: body || {},
        query: {},
        headers: token
            ? { authorization: `Bearer ${token}` }
            : {},
        get(name) {
            return this.headers[name.toLowerCase()];
        }
    };

    let index = 0;

    async function next(error) {
        if (error) throw error;

        const handler = handlers[index++];
        if (handler) await handler(req, res, next);
    }

    await next();
    return res;
}

async function callPendingGetRoute(token) {
    const handlers = findRoute("GET", "/admin/pending");
    const res = createResponse();

    const req = {
        params: {},
        query: {},
        headers: token
            ? { authorization: `Bearer ${token}` }
            : {},
        get(name) {
            return this.headers[name.toLowerCase()];
        }
    };

    let index = 0;

    async function next(error) {
        if (error) throw error;

        const handler = handlers[index++];
        if (handler) await handler(req, res, next);
    }

    await next();
    return res;
}
async function callGetRoute(routePath, req) {
    const handlers = findRoute("GET", routePath);
    const res = createResponse();
    await handlers[0](req, res);
    return res;
}

test.beforeEach(resetMocks);

test("GET route exposes only verified insurance records", async () => {
    const res = await callGetRoute("/", {
        params: {},
        query: {}
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, "success");
    assert.match(
        res.body.dataStatus,
        /STORED INSURANCE FUNDAMENTALS|NO INSURANCE FUNDAMENTALS AVAILABLE/
    );
});

test("GET route blocks pending insurance records", async () => {
    const res = await callGetRoute("/", {
        params: {},
        query: { verificationStatus: "PENDING" }
    });

    assert.equal(res.statusCode, 403);
});

test("Admin pending queue rejects missing authentication", async () => {
    const res = await callPendingGetRoute(null);

    assert.equal(res.statusCode, 401);
    assert.equal(transactionStats.connections, 0);
});

test("Admin pending queue rejects normal USER accounts", async () => {
    const res = await callPendingGetRoute(createToken(USER_ID));

    assert.equal(res.statusCode, 403);
    assert.equal(transactionStats.connections, 0);
});

test("ADMIN can access pending insurance queue", async () => {
    const res = await callPendingGetRoute(createToken(ADMIN_ID));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, "success");
    assert.equal(res.body.dataStatus, "PENDING INSURANCE REVIEW");
    assert.equal(res.body.count, 1);
    assert.equal(res.body.records[0].symbol, "NIACL");
    assert.equal(res.body.records[0].verificationStatus, "PENDING");
    assert.equal(transactionStats.connections, 0);
    assert.equal(transactionStats.audits, 0);
    assert.equal(transactionStats.updates, 0);
});
test("PATCH route rejects missing authentication", async () => {
    const res = await callPatchRoute(
        "1",
        { status: "VERIFIED", reviewNote: "Official sources checked." },
        null
    );

    assert.equal(res.statusCode, 401);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route rejects normal USER accounts", async () => {
    const res = await callPatchRoute(
        "1",
        { status: "VERIFIED", reviewNote: "Official sources checked." },
        createToken(USER_ID)
    );

    assert.equal(res.statusCode, 403);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route rejects invalid record IDs", async () => {
    const res = await callPatchRoute(
        "abc",
        { status: "VERIFIED", reviewNote: "Official sources checked." },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 400);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route rejects IDs above unsigned BIGINT range", async () => {
    const res = await callPatchRoute(
        "18446744073709551616",
        { status: "VERIFIED", reviewNote: "Official sources checked." },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 400);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route rejects PENDING as a review result", async () => {
    const res = await callPatchRoute(
        "1",
        { status: "PENDING", reviewNote: "Official sources checked." },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 400);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route rejects short review notes", async () => {
    const res = await callPatchRoute(
        "1",
        { status: "VERIFIED", reviewNote: "Too short" },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 400);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route rejects review notes longer than 1000 characters", async () => {
    const res = await callPatchRoute(
        "1",
        { status: "VERIFIED", reviewNote: "A".repeat(1001) },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 400);
    assert.equal(transactionStats.connections, 0);
});

test("PATCH route returns 404 for a missing insurance record", async () => {
    mockRecordExists = false;

    const res = await callPatchRoute(
        "999",
        { status: "VERIFIED", reviewNote: "Official sources checked." },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 404);
    assert.equal(transactionStats.begins, 1);
    assert.equal(transactionStats.rollbacks, 1);
    assert.equal(transactionStats.commits, 0);
    assert.equal(transactionStats.releases, 1);
});

test("PATCH route prevents reviewing an already-reviewed record", async () => {
    mockRecordStatus = "VERIFIED";

    const res = await callPatchRoute(
        "1",
        { status: "REJECTED", reviewNote: "Official sources checked." },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.currentStatus, "VERIFIED");
    assert.equal(transactionStats.rollbacks, 1);
    assert.equal(transactionStats.audits, 0);
    assert.equal(transactionStats.updates, 0);
    assert.equal(transactionStats.releases, 1);
});

test("ADMIN successfully verifies a pending insurance record and writes audit", async () => {
    const note = "Verified against official annual report disclosures.";

    const res = await callPatchRoute(
        "1",
        { status: "VERIFIED", reviewNote: note },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.record.previousStatus, "PENDING");
    assert.equal(res.body.record.verificationStatus, "VERIFIED");
    assert.equal(res.body.record.symbol, "GICRE");
    assert.equal(res.body.auditId, "701");

    assert.deepEqual(auditParams, [
        "1",
        String(ADMIN_ID),
        "PENDING",
        "VERIFIED",
        note
    ]);

    assert.equal(mockRecordStatus, "VERIFIED");
    assert.equal(transactionStats.audits, 1);
    assert.equal(transactionStats.updates, 1);
    assert.equal(transactionStats.commits, 1);
    assert.equal(transactionStats.rollbacks, 0);
    assert.equal(transactionStats.releases, 1);
});

test("ADMIN can reject a pending insurance record", async () => {
    const res = await callPatchRoute(
        "1",
        {
            status: "REJECTED",
            reviewNote: "Source document does not support reported values."
        },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.record.verificationStatus, "REJECTED");
    assert.equal(mockRecordStatus, "REJECTED");
    assert.equal(transactionStats.audits, 1);
    assert.equal(transactionStats.commits, 1);
});

test("Database failure rolls back insurance review", async () => {
    mockDatabaseFailure = true;

    const res = await callPatchRoute(
        "1",
        { status: "VERIFIED", reviewNote: "Official sources checked." },
        createToken(ADMIN_ID)
    );

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.success, false);
    assert.equal(transactionStats.rollbacks, 1);
    assert.equal(transactionStats.commits, 0);
    assert.equal(transactionStats.releases, 1);
});

test.after(() => {
    if (originalSecret === undefined) {
        delete process.env.JWT_SECRET;
    } else {
        process.env.JWT_SECRET = originalSecret;
    }
});
