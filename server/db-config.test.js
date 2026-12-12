const test = require("node:test");
const assert = require("node:assert/strict");

const { buildDatabaseConfig } = require("./db-config");

const baseEnv = {
    DB_HOST: "localhost",
    DB_PORT: "3306",
    DB_USER: "test_user",
    DB_PASSWORD: "test_password",
    DB_NAME: "stockai"
};

test("local configuration keeps SSL disabled by default", () => {
    const config = buildDatabaseConfig({ ...baseEnv });

    assert.equal(config.host, "localhost");
    assert.equal(config.port, 3306);
    assert.equal(config.database, "stockai");
    assert.equal(config.ssl, undefined);
    assert.equal(config.connectionLimit, 10);
});

test("production refuses to start when SSL is disabled", () => {
    assert.throws(
        () => buildDatabaseConfig({
            ...baseEnv,
            NODE_ENV: "production"
        }),
        /DB_SSL=true is required/
    );
});

test("SSL refuses to start without a CA certificate", () => {
    assert.throws(
        () => buildDatabaseConfig({
            ...baseEnv,
            DB_SSL: "true"
        }),
        /DB_SSL_CA must contain/
    );
});

test("SSL enables verified TLS when a CA certificate is supplied", () => {
    const config = buildDatabaseConfig({
        ...baseEnv,
        DB_SSL: "true",
        DB_SSL_CA: "-----BEGIN CERTIFICATE-----\\nTEST\\n-----END CERTIFICATE-----"
    });

    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.equal(config.ssl.servername, "localhost");
    assert.match(config.ssl.ca, /\n/);
});

test("production accepts SSL only with a CA certificate", () => {
    const config = buildDatabaseConfig({
        ...baseEnv,
        NODE_ENV: "production",
        DB_SSL: "true",
        DB_SSL_CA: "TEST CA CERTIFICATE"
    });

    assert.equal(config.ssl.rejectUnauthorized, true);
});