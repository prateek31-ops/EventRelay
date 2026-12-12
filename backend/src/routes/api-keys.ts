
import type { FastifyPluginAsync } from "fastify";

import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";

import {
    generateApiKey,
    hashToken
} from "../auth.js";

import { findSession } from "./auth.js";
import { getWorkspaceId } from "../workspace-auth.js";

import {
    getWorkspaceLimits,
    WorkspaceLimitError
} from "../limits.js";

interface CreateApiKeyBody {
    name: string;
}

interface ApiKeyParams {
    id: string;
}

// Never expose stored API key hashes
const publicKeyFields = {
    id: true,
    name: true,
    prefix: true,
    createdAt: true,
    lastUsedAt: true,
    revokedAt: true
} as const;

const apiKeyRoutes: FastifyPluginAsync = async (app) => {

    // Only authenticated users can manage API keys
    app.addHook("preHandler", async (req, reply) => {

        // API keys cannot generate other API keys
        if (req.headers["x-api-key"] !== undefined) {
            return reply.code(403).send({
                message: "A login session is required"
            });
        }

        const session = await findSession(req);

        if (!session) {
            return reply.code(401).send({
                message: "Authentication required"
            });
        }

        // Prevent demo users from managing API keys
        if (session.workspace.isDemo) {
            return reply.code(403).send({
                message:
                    "API key management is unavailable in demo workspaces"
            });
        }
    });

    // ==============================
    // CREATE API KEY
    // ==============================

    app.post<{ Body: CreateApiKeyBody }>(
        "/api/keys",
        {
            config: {
                rateLimit: {
                    max: 5,
                    timeWindow: "1 minute"
                }
            },

            schema: {
                body: {
                    type: "object",
                    required: ["name"],
                    additionalProperties: false,

                    properties: {
                        name: {
                            type: "string",
                            minLength: 1,
                            maxLength: 80,
                            pattern: "\\S"
                        }
                    }
                }
            }
        },

        async (req, reply) => {
            const workspaceId = getWorkspaceId(req);

            const rawKey = generateApiKey();

            try {
                const record = await prisma.$transaction(
                    async (tx) => {

                        // Serialize API key creation
                        // within the workspace
                        await tx.$queryRaw`
                            SELECT "id"
                            FROM "Workspace"
                            WHERE "id" = ${workspaceId}
                            FOR UPDATE
                        `;

                        const workspace =
                            await tx.workspace.findUniqueOrThrow({
                                where: {
                                    id: workspaceId
                                }
                            });

                        const limits = getWorkspaceLimits(
                            workspace.isDemo
                        );

                        // Count only active API keys
                        const activeKeys =
                            await tx.apiKey.count({
                                where: {
                                    workspaceId,
                                    revokedAt: null
                                }
                            });

                        // Enforce workspace API key quota
                        if (
                            activeKeys >= limits.MAX_API_KEYS
                        ) {
                            throw new WorkspaceLimitError(
                                `Active API key limit reached (${limits.MAX_API_KEYS} keys). Revoke an existing key first.`
                            );
                        }

                        // Store only the key hash
                        return tx.apiKey.create({
                            data: {
                                workspaceId,
                                name: req.body.name.trim(),
                                keyHash: hashToken(rawKey),
                                prefix: rawKey.slice(0, 16)
                            },

                            select: publicKeyFields
                        });
                    },

                    {
                        isolationLevel:
                            Prisma.TransactionIsolationLevel.ReadCommitted
                    }
                );

                return reply.code(201).send({
                    message: "API key created successfully",
                    apiKey: rawKey,
                    record
                });
            }

            catch (error) {

                if (error instanceof WorkspaceLimitError) {
                    return reply.code(429).send({
                        message: error.message
                    });
                }

                req.log.error(error);

                return reply.code(500).send({
                    message: "Failed to create API key"
                });
            }
        }
    );

    // ==============================
    // LIST PERSONAL API KEYS
    // ==============================

    app.get("/api/keys", async (req, reply) => {
        const workspaceId = getWorkspaceId(req);

        try {
            const keys = await prisma.apiKey.findMany({
                where: {
                    workspaceId
                },

                select: publicKeyFields,

                orderBy: {
                    createdAt: "desc"
                },

                take: 100
            });

            return {
                count: keys.length,
                keys
            };
        }

        catch (error) {
            req.log.error(error);

            return reply.code(500).send({
                message: "Failed to retrieve API keys"
            });
        }
    });

    // ==============================
    // REVOKE API KEY
    // ==============================

    app.delete<{ Params: ApiKeyParams }>(
        "/api/keys/:id",

        async (req, reply) => {
            const workspaceId = getWorkspaceId(req);

            try {
                const result = await prisma.apiKey.updateMany({
                    where: {
                        id: req.params.id,
                        workspaceId,
                        revokedAt: null
                    },

                    data: {
                        revokedAt: new Date()
                    }
                });

                if (result.count !== 1) {
                    return reply.code(404).send({
                        message:
                            "API key not found or already revoked"
                    });
                }

                return {
                    message: "API key revoked successfully"
                };
            }

            catch (error) {
                req.log.error(error);

                return reply.code(500).send({
                    message: "Failed to revoke API key"
                });
            }
        }
    );
};

export default apiKeyRoutes;
