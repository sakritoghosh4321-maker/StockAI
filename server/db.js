const mysql = require("mysql2/promise");
require("dotenv").config({ path: require("path").join(__dirname, ".env") });

const { buildDatabaseConfig } = require("./db-config");

const pool = mysql.createPool(buildDatabaseConfig());

module.exports = pool;