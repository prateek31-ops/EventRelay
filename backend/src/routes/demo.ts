
import type { FastifyPluginAsync } from "fastify";

import { prisma } from "../db.js";

import {
    generateSessionToken,
    hashToken,
    SESSION_COOKIE,
    DEMO_DURATION_MS
} from "../auth.js";

const demoRoutes: FastifyPluginAsync = async (app) => {

    app.post(
        "/api/auth/demo",
        {
            config: {
                rateLimit: {
                    max: 3,
                    timeWindow: "1 minute"
                }
            }
        },

        async (req, reply) => {

            reply.header("Cache-Control", "no-store");

            // Protect against cross-origin requests
            const allowedOrigins = new Set([
                "http://localhost:8080",
                "http://127.0.0.1:8080",
                "http://localhost:5173",
                "http://127.0.0.1:5173",
                "http://localhost:3000",
                "http://127.0.0.1:3000",
                process.env.APP_ORIGIN
            ]);

            const origin = req.headers.origin;

            if (
                !origin ||
                !allowedOrigins.has(origin) ||
                req.headers["sec-fetch-site"] === "cross-site"
            ) {
                return reply.code(403).send({
                    message: "Origin not allowed"
                });
            }

            const token = generateSessionToken();

            const expiresAt = new Date(
                Date.now() + DEMO_DURATION_MS
            );

            try {
                const workspace =
                    await prisma.$transaction(
                        async (tx) => {

                            // Create an isolated demo workspace
                            const workspace =
                                await tx.workspace.create({
                                    data: {
                                        name: "Demo Workspace",
                                        isDemo: true,
                                        expiresAt
                                    }
                                });

                            // Configure the test receiver
                            await tx.destination.create({
                                data: {
                                    workspaceId: workspace.id,
                                    name: "Demo Webhook Receiver",
                                    url: "http://127.0.0.1:4000/webhook",
                                    enabled: true
                                }
                            });

                            // Create a temporary login session
                            await tx.session.create({
                                data: {
                                    workspaceId: workspace.id,
                                    tokenHash: hashToken(token),
                                    expiresAt
                                }
                            });

                            return workspace;
                        }
                    );

                reply.setCookie(
                    SESSION_COOKIE,
                    token,
                    {
                        httpOnly: true,
                        secure:
                            process.env.COOKIE_SECURE === "true",
                        sameSite: "strict",
                        path: "/",
                        maxAge: DEMO_DURATION_MS / 1000
                    }
                );

                return reply.code(201).send({
                    message: "Demo workspace created",
                    user: null,
                    workspace
                });
            }

            catch (error) {
                req.log.error(error);

                return reply.code(500).send({
                    message:
                        "Failed to create demo workspace"
                });
            }
        }
    );
};

export default demoRoutes;
