function buildDatabaseConfig(env = process.env) {
    const isProduction = env.NODE_ENV === "production";
    const sslEnabled = env.DB_SSL === "true";
    const sslCa = env.DB_SSL_CA?.replace(/\\n/g, "\n").trim();

    if (isProduction && !sslEnabled) {
        throw new Error("DB_SSL=true is required for production database connections.");
    }

    if (sslEnabled && !sslCa) {
        throw new Error("DB_SSL_CA must contain the database CA certificate when DB_SSL=true.");
    }

    return {
        host: env.DB_HOST,
        port: Number(env.DB_PORT),
        user: env.DB_USER,
        password: env.DB_PASSWORD,
        database: env.DB_NAME,
        ...(sslEnabled ? {
            ssl: {
                ca: sslCa,
                servername: env.DB_HOST,
                rejectUnauthorized: true
            }
        } : {}),
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0
    };
}

module.exports = { buildDatabaseConfig };