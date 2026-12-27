"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const crypto_1 = require("crypto");
const router = (0, express_1.Router)();
const prisma = new client_1.PrismaClient();
const OTP_EXPIRY_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;
const SESSION_DAYS = 30;
function hashValue(value) {
    return (0, crypto_1.createHash)("sha256")
        .update(value)
        .digest("hex");
}
function normalizeEmail(email) {
    return email.trim().toLowerCase();
}
function createSessionToken() {
    return (0, crypto_1.randomBytes)(32).toString("hex");
}
function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => {
        const entities = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
        };
        return entities[character];
    });
}
function hashesMatch(first, second) {
    const firstBuffer = Buffer.from(first, "hex");
    const secondBuffer = Buffer.from(second, "hex");
    if (firstBuffer.length !== secondBuffer.length) {
        return false;
    }
    return (0, crypto_1.timingSafeEqual)(firstBuffer, secondBuffer);
}
function isValidEmail(email) {
    return (email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
}
function isValidSessionToken(token) {
    return /^[a-f0-9]{64}$/i.test(token);
}
async function sendVerificationEmail(email, fullName, otp) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    if (!apiKey || !senderEmail) {
        throw new Error("Email service is not configured.");
    }
    const safeName = escapeHtml(fullName);
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "api-key": apiKey,
        },
        body: JSON.stringify({
            sender: {
                name: "MY-AUDITOR",
                email: senderEmail,
            },
            to: [
                {
                    email,
                    name: fullName,
                },
            ],
            subject: "Verify your MY-AUDITOR account",
            htmlContent: `
          <div style="font-family:Arial,sans-serif;background:#f8fafc;padding:30px">
            <div style="max-width:520px;margin:auto;background:white;padding:35px;border-radius:14px">
              <h2 style="color:#0f172a">Welcome to MY-AUDITOR</h2>

              <p>Hello ${safeName},</p>

              <p>Use the verification code below to activate your account.</p>

              <div style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#059669;padding:20px 0">
                ${otp}
              </div>

              <p>This code expires in ${OTP_EXPIRY_MINUTES} minutes.</p>

              <p>If you did not request this account, you can ignore this email.</p>

              <hr style="border:none;border-top:1px solid #e2e8f0;margin:25px 0"/>

              <p style="font-size:12px;color:#64748b">
                MY-AUDITOR — Intelligent Business Auditing
              </p>
            </div>
          </div>
        `,
        }),
    });
    if (!response.ok) {
        const errorText = await response.text();
        console.error("Brevo email error:", errorText);
        throw new Error("Unable to send verification email.");
    }
}
async function createUserSession(userId) {
    const token = createSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
    await prisma.session.create({
        data: {
            userId,
            tokenHash: hashValue(token),
            expiresAt,
        },
    });
    return {
        token,
        expiresAt,
    };
}
// REGISTER ACCOUNT
router.post("/signup", async (req, res) => {
    try {
        const { fullName, email, phone, password } = req.body || {};
        if (typeof fullName !== "string" ||
            typeof email !== "string" ||
            typeof phone !== "string" ||
            typeof password !== "string") {
            return res.status(400).json({
                success: false,
                message: "All required fields must be completed.",
            });
        }
        const cleanName = fullName.trim();
        const cleanPhone = phone.trim();
        const normalizedEmail = normalizeEmail(email);
        if (cleanName.length < 2 ||
            cleanName.length > 100) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid full name.",
            });
        }
        if (!isValidEmail(normalizedEmail)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid email address.",
            });
        }
        if (cleanPhone.length < 7 ||
            cleanPhone.length > 30) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid phone number.",
            });
        }
        if (password.length < 8 || password.length > 128) {
            return res.status(400).json({
                success: false,
                message: "Password must contain between 8 and 128 characters.",
            });
        }
        if (!/[A-Z]/.test(password) ||
            !/[a-z]/.test(password) ||
            !/[0-9]/.test(password) ||
            !/[^A-Za-z0-9]/.test(password)) {
            return res.status(400).json({
                success: false,
                message: "Password must include uppercase, lowercase, number and special character.",
            });
        }
        const existingUser = await prisma.user.findUnique({
            where: {
                email: normalizedEmail,
            },
        });
        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: existingUser.emailVerifiedAt
                    ? "An account with this email already exists. Please sign in."
                    : "An account already exists. Please request a new verification code.",
            });
        }
        const passwordHash = await bcryptjs_1.default.hash(password, 12);
        const otp = (0, crypto_1.randomInt)(100000, 1000000).toString();
        const user = await prisma.user.create({
            data: {
                fullName: cleanName,
                email: normalizedEmail,
                phone: cleanPhone,
                passwordHash,
                emailVerifications: {
                    create: {
                        codeHash: hashValue(otp),
                        expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
                    },
                },
            },
        });
        try {
            await sendVerificationEmail(user.email, user.fullName, otp);
        }
        catch (emailError) {
            await prisma.user.delete({
                where: {
                    id: user.id,
                },
            });
            throw emailError;
        }
        return res.status(201).json({
            success: true,
            message: "Your account has been created. Check your email for the verification code.",
        });
    }
    catch (error) {
        console.error("Signup error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to create your account right now. Please try again.",
        });
    }
});
// VERIFY EMAIL
router.post("/verify-otp", async (req, res) => {
    try {
        const { email, otp } = req.body || {};
        if (typeof email !== "string" ||
            typeof otp !== "string") {
            return res.status(400).json({
                success: false,
                message: "Email and verification code are required.",
            });
        }
        const normalizedEmail = normalizeEmail(email);
        const cleanOtp = otp.trim();
        if (!isValidEmail(normalizedEmail) ||
            !/^\d{6}$/.test(cleanOtp)) {
            return res.status(400).json({
                success: false,
                message: "Invalid or expired verification code.",
            });
        }
        const user = await prisma.user.findUnique({
            where: {
                email: normalizedEmail,
            },
            include: {
                emailVerifications: {
                    where: {
                        consumedAt: null,
                    },
                    orderBy: {
                        createdAt: "desc",
                    },
                    take: 1,
                },
            },
        });
        if (!user) {
            return res.status(400).json({
                success: false,
                message: "Invalid or expired verification code.",
            });
        }
        if (user.emailVerifiedAt) {
            return res.status(400).json({
                success: false,
                message: "This email address is already verified.",
            });
        }
        const verification = user.emailVerifications[0];
        if (!verification ||
            verification.expiresAt.getTime() <= Date.now()) {
            return res.status(400).json({
                success: false,
                message: "Your verification code has expired. Request a new one.",
            });
        }
        if (verification.attempts >= OTP_MAX_ATTEMPTS) {
            return res.status(429).json({
                success: false,
                message: "Too many incorrect attempts. Request a new code.",
            });
        }
        if (!hashesMatch(hashValue(cleanOtp), verification.codeHash)) {
            await prisma.emailVerification.update({
                where: {
                    id: verification.id,
                },
                data: {
                    attempts: {
                        increment: 1,
                    },
                },
            });
            return res.status(400).json({
                success: false,
                message: "Incorrect verification code.",
            });
        }
        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
        await prisma.$transaction([
            prisma.emailVerification.update({
                where: {
                    id: verification.id,
                },
                data: {
                    consumedAt: new Date(),
                },
            }),
            prisma.user.update({
                where: {
                    id: user.id,
                },
                data: {
                    emailVerifiedAt: new Date(),
                },
            }),
            prisma.session.create({
                data: {
                    userId: user.id,
                    tokenHash: hashValue(token),
                    expiresAt,
                },
            }),
            prisma.emailVerification.updateMany({
                where: {
                    userId: user.id,
                    consumedAt: null,
                },
                data: {
                    consumedAt: new Date(),
                },
            }),
        ]);
        return res.status(200).json({
            success: true,
            message: "Your email has been verified successfully.",
            token,
            expiresAt: expiresAt.toISOString(),
            user: {
                id: user.id,
                fullName: user.fullName,
                email: user.email,
            },
        });
    }
    catch (error) {
        console.error("Email verification error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to verify your email right now.",
        });
    }
});
// RESEND VERIFICATION CODE
router.post("/resend-otp", async (req, res) => {
    try {
        const { email } = req.body || {};
        if (typeof email !== "string") {
            return res.status(400).json({
                success: false,
                message: "Email is required.",
            });
        }
        const normalizedEmail = normalizeEmail(email);
        if (!isValidEmail(normalizedEmail)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid email address.",
            });
        }
        const user = await prisma.user.findUnique({
            where: {
                email: normalizedEmail,
            },
            include: {
                emailVerifications: {
                    orderBy: {
                        createdAt: "desc",
                    },
                    take: 1,
                },
            },
        });
        if (!user || user.emailVerifiedAt) {
            return res.status(400).json({
                success: false,
                message: "Unable to process this verification request.",
            });
        }
        const latestVerification = user.emailVerifications[0];
        if (latestVerification &&
            Date.now() - latestVerification.createdAt.getTime() <
                RESEND_COOLDOWN_SECONDS * 1000) {
            return res.status(429).json({
                success: false,
                message: "Please wait before requesting another code.",
            });
        }
        const otp = (0, crypto_1.randomInt)(100000, 1000000).toString();
        const verification = await prisma.$transaction(async (transaction) => {
            await transaction.emailVerification.updateMany({
                where: {
                    userId: user.id,
                    consumedAt: null,
                },
                data: {
                    consumedAt: new Date(),
                },
            });
            return transaction.emailVerification.create({
                data: {
                    userId: user.id,
                    codeHash: hashValue(otp),
                    expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
                },
            });
        });
        try {
            await sendVerificationEmail(user.email, user.fullName, otp);
        }
        catch (emailError) {
            console.error("Resend email error:", emailError);
            await prisma.emailVerification.update({
                where: {
                    id: verification.id,
                },
                data: {
                    consumedAt: new Date(),
                },
            });
            return res.status(502).json({
                success: false,
                message: "Unable to send your verification email.",
            });
        }
        return res.status(200).json({
            success: true,
            message: "A new verification code has been sent.",
        });
    }
    catch (error) {
        console.error("Resend OTP error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to resend verification code.",
        });
    }
});
// SIGN IN
router.post("/signin", async (req, res) => {
    try {
        const { email, password } = req.body || {};
        if (typeof email !== "string" ||
            typeof password !== "string" ||
            !email.trim() ||
            !password) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required.",
            });
        }
        const normalizedEmail = normalizeEmail(email);
        if (!isValidEmail(normalizedEmail)) {
            return res.status(400).json({
                success: false,
                message: "Invalid email or password.",
            });
        }
        const user = await prisma.user.findUnique({
            where: {
                email: normalizedEmail,
            },
        });
        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password.",
            });
        }
        const passwordMatches = await bcryptjs_1.default.compare(password, user.passwordHash);
        if (!passwordMatches) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password.",
            });
        }
        if (!user.emailVerifiedAt) {
            return res.status(403).json({
                success: false,
                message: "Please verify your email before signing in.",
                verificationRequired: true,
                email: user.email,
            });
        }
        const session = await createUserSession(user.id);
        return res.status(200).json({
            success: true,
            message: "Signed in successfully.",
            token: session.token,
            expiresAt: session.expiresAt.toISOString(),
            user: {
                id: user.id,
                fullName: user.fullName,
                email: user.email,
            },
        });
    }
    catch (error) {
        console.error("Signin error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to sign in right now.",
        });
    }
});
// VALIDATE SESSION
router.get("/me", async (req, res) => {
    try {
        const authorization = req.headers.authorization;
        if (!authorization?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required.",
            });
        }
        const token = authorization.slice(7).trim();
        if (!isValidSessionToken(token)) {
            return res.status(401).json({
                success: false,
                message: "Invalid authentication token.",
            });
        }
        const session = await prisma.session.findUnique({
            where: {
                tokenHash: hashValue(token),
            },
            include: {
                user: {
                    include: {
                        memberships: {
                            include: {
                                business: {
                                    include: {
                                        branches: {
                                            orderBy: {
                                                createdAt: "asc",
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
        if (!session ||
            session.revokedAt ||
            session.expiresAt.getTime() <= Date.now() ||
            !session.user.emailVerifiedAt) {
            return res.status(401).json({
                success: false,
                authenticated: false,
                message: "Your session is invalid or expired.",
            });
        }
        const businesses = session.user.memberships.map((membership) => ({
            businessId: membership.business.id,
            businessName: membership.business.name,
            industry: membership.business.industry,
            role: membership.role,
            branches: membership.business.branches.map((branch) => ({
                branchId: branch.id,
                branchName: branch.name,
            })),
        }));
        return res.status(200).json({
            success: true,
            authenticated: true,
            user: {
                id: session.user.id,
                fullName: session.user.fullName,
                email: session.user.email,
            },
            businesses,
            hasBusiness: businesses.length > 0,
        });
    }
    catch (error) {
        console.error("Session validation error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to validate your session.",
        });
    }
});
// SIGN OUT
router.post("/logout", async (req, res) => {
    try {
        const authorization = req.headers.authorization;
        if (!authorization?.startsWith("Bearer ")) {
            return res.status(200).json({
                success: true,
                message: "Signed out.",
            });
        }
        const token = authorization.slice(7).trim();
        if (!isValidSessionToken(token)) {
            return res.status(200).json({
                success: true,
                message: "Signed out.",
            });
        }
        await prisma.session.updateMany({
            where: {
                tokenHash: hashValue(token),
                revokedAt: null,
            },
            data: {
                revokedAt: new Date(),
            },
        });
        return res.status(200).json({
            success: true,
            message: "Signed out successfully.",
        });
    }
    catch (error) {
        console.error("Logout error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to sign out.",
        });
    }
});
exports.default = router;
