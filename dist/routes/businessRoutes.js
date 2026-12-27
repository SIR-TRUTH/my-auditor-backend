"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const requireAuth_1 = require("../middleware/requireAuth");
const router = (0, express_1.Router)();
const prisma = new client_1.PrismaClient();
// All business routes require authentication.
router.use(requireAuth_1.requireAuth);
// Check whether a user belongs to a business.
async function getMembership(userId, businessId) {
    return prisma.businessMembership.findUnique({
        where: {
            userId_businessId: {
                userId,
                businessId,
            },
        },
    });
}
// REGISTER BUSINESS AND FIRST BRANCH
router.post("/register", async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required.",
            });
        }
        const { businessName, industry, branchName, } = req.body;
        if (typeof businessName !== "string" ||
            !businessName.trim()) {
            return res.status(400).json({
                success: false,
                message: "Business name is required.",
            });
        }
        if (businessName.trim().length > 150) {
            return res.status(400).json({
                success: false,
                message: "Business name cannot exceed 150 characters.",
            });
        }
        const cleanBranchName = typeof branchName === "string" && branchName.trim()
            ? branchName.trim()
            : "Main Branch";
        if (cleanBranchName.length > 150) {
            return res.status(400).json({
                success: false,
                message: "Branch name cannot exceed 150 characters.",
            });
        }
        const cleanIndustry = typeof industry === "string" && industry.trim()
            ? industry.trim()
            : "Retail";
        const result = await prisma.$transaction(async (tx) => {
            const business = await tx.business.create({
                data: {
                    name: businessName.trim(),
                    industry: cleanIndustry,
                },
            });
            const branch = await tx.branch.create({
                data: {
                    businessId: business.id,
                    name: cleanBranchName,
                },
            });
            const membership = await tx.businessMembership.create({
                data: {
                    userId,
                    businessId: business.id,
                    role: "OWNER",
                },
            });
            return {
                business,
                branch,
                membership,
            };
        });
        return res.status(201).json({
            success: true,
            message: "Business and branch created successfully.",
            businessId: result.business.id,
            branchId: result.branch.id,
            business: result.business,
            branch: result.branch,
            membership: {
                role: result.membership.role,
            },
        });
    }
    catch (error) {
        console.error("Business registration error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to register business.",
        });
    }
});
// FETCH ALL BRANCHES BELONGING TO A BUSINESS
router.get("/:businessId/branches", async (req, res) => {
    try {
        const userId = req.userId;
        const { businessId } = req.params;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required.",
            });
        }
        const membership = await getMembership(userId, businessId);
        if (!membership) {
            return res.status(404).json({
                success: false,
                message: "Business not found or access denied.",
            });
        }
        const branches = await prisma.branch.findMany({
            where: {
                businessId,
            },
            orderBy: {
                createdAt: "asc",
            },
        });
        return res.status(200).json({
            success: true,
            branches,
        });
    }
    catch (error) {
        console.error("Branch retrieval error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve branches.",
        });
    }
});
// CREATE ADDITIONAL BRANCH
router.post("/:businessId/branches", async (req, res) => {
    try {
        const userId = req.userId;
        const { businessId } = req.params;
        const { branchName } = req.body;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required.",
            });
        }
        if (typeof branchName !== "string" ||
            !branchName.trim()) {
            return res.status(400).json({
                success: false,
                message: "Branch name is required.",
            });
        }
        if (branchName.trim().length > 150) {
            return res.status(400).json({
                success: false,
                message: "Branch name cannot exceed 150 characters.",
            });
        }
        const membership = await getMembership(userId, businessId);
        if (!membership) {
            return res.status(404).json({
                success: false,
                message: "Business not found or access denied.",
            });
        }
        if (membership.role !== "OWNER" &&
            membership.role !== "ADMIN") {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to create branches.",
            });
        }
        const branch = await prisma.branch.create({
            data: {
                businessId,
                name: branchName.trim(),
            },
        });
        return res.status(201).json({
            success: true,
            message: "Branch created successfully.",
            branch,
        });
    }
    catch (error) {
        console.error("Branch creation error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to create branch.",
        });
    }
});
// FETCH BUSINESS DASHBOARD DATA
router.get("/:businessId/dashboard", async (req, res) => {
    try {
        const userId = req.userId;
        const { businessId } = req.params;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required.",
            });
        }
        const membership = await getMembership(userId, businessId);
        if (!membership) {
            return res.status(404).json({
                success: false,
                message: "Business not found or access denied.",
            });
        }
        const business = await prisma.business.findUnique({
            where: {
                id: businessId,
            },
            include: {
                products: true,
                auditFindings: {
                    orderBy: {
                        createdAt: "desc",
                    },
                },
            },
        });
        if (!business) {
            return res.status(404).json({
                success: false,
                message: "Business profile not found.",
            });
        }
        const totalAlerts = business.auditFindings.length;
        const criticalAlerts = business.auditFindings.filter((finding) => finding.severity === "CRITICAL").length;
        return res.status(200).json({
            success: true,
            businessName: business.name,
            industry: business.industry,
            role: membership.role,
            executiveSummary: "Business onboarded successfully! Process POS sales data or run on-demand inventory audits to inspect store operations.",
            summary: {
                totalRevenue: 0,
                totalExpenses: 0,
                netProfit: 0,
                profitMargin: "0.0%",
                status: "Live",
            },
            auditAlerts: {
                totalAlerts,
                criticalAlerts,
                recentFindings: business.auditFindings,
            },
            inventory: {
                totalTrackedProducts: business.products.length,
            },
        });
    }
    catch (error) {
        console.error("Dashboard endpoint error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to retrieve business dashboard.",
        });
    }
});
exports.default = router;
