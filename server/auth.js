const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("./db");
const { authenticateToken, requireAdmin } = require("./auth-middleware");
const { rateLimit } = require("express-rate-limit");

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many login attempts. Please try again in 15 minutes."
    }
});

const router = express.Router();

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;

    if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error("JWT_SECRET is missing or too short.");
    }

    return secret;
}

router.post("/login", loginLimiter, async (req, res) => {
    try {
        const email = typeof req.body?.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "";

        const password = typeof req.body?.password === "string"
            ? req.body.password
            : "";

        if (
            !email ||
            email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            !password ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const [users] = await pool.execute(
            `SELECT id, email, password_hash, role, is_active
             FROM users
             WHERE email = ?
             LIMIT 1`,
            [email]
        );

        if (!users.length) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const user = users[0];
        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches || Number(user.is_active) !== 1) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        if (!["USER", "ADMIN"].includes(user.role)) {
            return res.status(403).json({
                success: false,
                message: "This account does not have an application role."
            });
        }

        await pool.execute(
            "UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?",
            [user.id]
        );

        const token = jwt.sign(
            { sub: String(user.id) },
            getJwtSecret(),
            {
                expiresIn: process.env.JWT_EXPIRES_IN || "15m",
                issuer: "StockAI",
                audience: "StockAI"
            }
        );

        return res.json({
            success: true,
            token,
            expiresIn: process.env.JWT_EXPIRES_IN || "15m",
            user: {
                id: String(user.id),
                email: user.email,
                role: user.role
            }
        });
    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to process login."
        });
    }
});


router.post("/users", authenticateToken, requireAdmin, async (req, res) => {
    try {
        const email = typeof req.body?.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "";

        const password = typeof req.body?.password === "string"
            ? req.body.password
            : "";

        if (
            !email ||
            email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid email address is required."
            });
        }

        if (
            password.length < 12 ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 12 characters and at most 72 UTF-8 bytes."
            });
        }

        const [existingUsers] = await pool.execute(
            "SELECT id FROM users WHERE email = ? LIMIT 1",
            [email]
        );

        if (existingUsers.length > 0) {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists."
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const [result] = await pool.execute(
            `INSERT INTO users (email, password_hash, role, is_active)
             VALUES (?, ?, 'USER', FALSE)`,
            [email, passwordHash]
        );

        return res.status(201).json({
            success: true,
            message: "User account created. Activate it before the user can sign in.",
            user: {
                id: String(result.insertId),
                email,
                role: "USER",
                is_active: false
            }
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists."
            });
        }

        console.error("User account creation error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to create user account."
        });
    }
});

router.get("/users", authenticateToken, requireAdmin, async (req, res) => {
    try {
        const [users] = await pool.execute(
            `SELECT id, email, role, is_active, created_at, last_login_at
             FROM users
             WHERE role = 'USER'
             ORDER BY created_at DESC, id DESC`
        );

        return res.json({
            success: true,
            users: users.map(user => ({
                ...user,
                id: String(user.id),
                is_active: Boolean(user.is_active)
            }))
        });
    } catch (error) {
        console.error("User account listing error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to load user accounts."
        });
    }
});

router.patch("/users/:id/status", authenticateToken, requireAdmin, async (req, res) => {
    try {
        const userId = req.params.id;

        if (
            !/^[1-9]\d*$/.test(userId) ||
            BigInt(userId) > 18446744073709551615n
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid user ID is required."
            });
        }

        if (typeof req.body?.is_active !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "is_active must be a boolean."
            });
        }

        const [users] = await pool.execute(
            `SELECT id, email, is_active
             FROM users
             WHERE id = ? AND role = 'USER'
             LIMIT 1`,
            [userId]
        );

        if (users.length === 0) {
            return res.status(404).json({
                success: false,
                message: "User account not found."
            });
        }

        await pool.execute(
            `UPDATE users
             SET is_active = ?
             WHERE id = ? AND role = 'USER'`,
            [req.body.is_active ? 1 : 0, userId]
        );

        return res.json({
            success: true,
            message: req.body.is_active
                ? "User account activated."
                : "User account deactivated.",
            user: {
                id: String(users[0].id),
                email: users[0].email,
                role: "USER",
                is_active: req.body.is_active
            }
        });
    } catch (error) {
        console.error("User account status update error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update user account status."
        });
    }
});
router.get("/me", authenticateToken, (req, res) => {
    return res.json({
        success: true,
        user: req.user
    });
});

module.exports = router;
