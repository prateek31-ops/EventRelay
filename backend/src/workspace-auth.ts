
import type {
    FastifyRequest,
    FastifyReply
} from "fastify";

import { prisma } from "./db.js";
import { hashToken } from "./auth.js";
import { findSession } from "./routes/auth.js";

declare module "fastify" {
    interface FastifyRequest {
        workspaceId: string | null;
    }
}

// Check whether browser requests originate
// from our own frontend
function isAllowedOrigin(
    request: FastifyRequest
): boolean {
    const allowedOrigins = new Set([
        "http://localhost:8080",
        "http://127.0.0.1:8080",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        process.env.APP_ORIGIN
    ]);

    const origin = request.headers.origin;

    return (
        typeof origin === "string" &&
        allowedOrigins.has(origin) &&
        request.headers["sec-fetch-site"] !== "cross-site"
    );
}

// Authenticate a workspace using either
// a personal API key or a session cookie
export async function authenticateWorkspace(
    request: FastifyRequest,
    reply: FastifyReply
) {
    request.workspaceId = null;

    reply.header("Cache-Control", "no-store");

    const apiKey = request.headers["x-api-key"];

    // ==============================
    // PERSONAL API KEY AUTHENTICATION
    // ==============================

    if (apiKey !== undefined) {
        if (
            typeof apiKey !== "string" ||
            !/^er_live_[a-f0-9]{64}$/.test(apiKey)
        ) {
            return reply.code(401).send({
                message: "Invalid API key"
            });
        }

        const record = await prisma.apiKey.findUnique({
            where: {
                keyHash: hashToken(apiKey)
            },
            include: {
                workspace: true
            }
        });

        if (!record || record.revokedAt) {
            return reply.code(401).send({
                message: "Invalid or revoked API key"
            });
        }

        if (
            record.workspace.expiresAt &&
            record.workspace.expiresAt <= new Date()
        ) {
            return reply.code(401).send({
                message: "Workspace has expired"
            });
        }

        request.workspaceId = record.workspaceId;

        return;
    }

    // ==============================
    // SESSION COOKIE AUTHENTICATION
    // ==============================

    const session = await findSession(request);

    if (!session) {
        return reply.code(401).send({
            message: "Authentication required"
        });
    }

    // Protect browser-based mutations
    // against cross-origin requests
    const safeMethods = ["GET", "HEAD", "OPTIONS"];

    if (
        !safeMethods.includes(request.method) &&
        !isAllowedOrigin(request)
    ) {
        return reply.code(403).send({
            message: "Origin not allowed"
        });
    }

    request.workspaceId = session.workspaceId;
}

// Retrieve the authenticated workspace ID
export function getWorkspaceId(
    request: FastifyRequest
): string {
    if (!request.workspaceId) {
        throw new Error(
            "Workspace authentication is missing"
        );
    }

    return request.workspaceId;
}
