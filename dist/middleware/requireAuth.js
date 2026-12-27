"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireAuth = requireAuth;
const client_1 = require("@prisma/client");
const crypto_1 = require("crypto");
const prisma = new client_1.PrismaClient();
function hashToken(token) {
    return (0, crypto_1.createHash)("sha256")
        .update(token)
        .digest("hex");
}
async function requireAuth(req, res, next) {
    try {
        const authorization = req.headers.authorization;
        if (!authorization?.startsWith("Bearer ")) {
            res.status(401).json({
                success: false,
                message: "Authentication required. Please sign in.",
            });
            return;
        }
        const token = authorization.slice(7).trim();
        if (!/^[a-f0-9]{64}$/i.test(token)) {
            res.status(401).json({
                success: false,
                message: "Invalid authentication token.",
            });
            return;
        }
        const session = await prisma.session.findUnique({
            where: {
                tokenHash: hashToken(token),
            },
            include: {
                user: true,
            },
        });
        if (!session ||
            session.revokedAt ||
            session.expiresAt.getTime() <= Date.now() ||
            !session.user.emailVerifiedAt) {
            res.status(401).json({
                success: false,
                message: "Your session is invalid or expired. Please sign in again.",
            });
            return;
        }
        req.userId = session.userId;
        next();
    }
    catch (error) {
        console.error("Authentication middleware error:", error);
        res.status(500).json({
            success: false,
            message: "Unable to verify your authentication.",
        });
    }
}
