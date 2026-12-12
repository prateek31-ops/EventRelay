
import demoRoutes from "./routes/demo.js";
import apiKeyRoutes from "./routes/api-keys.js";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";

import { prisma } from "./db.js";
import { authenticateWorkspace } from "./workspace-auth.js";

import authRoutes from "./routes/auth.js";
import destinationRoutes from "./routes/destinations.js";
import eventRoutes from "./routes/events.js";
import deliveryRoutes from "./routes/deliveries.js";

const app = Fastify({
    logger: {
        redact: [
            "req.headers.authorization",
            "req.headers.x-api-key",
            "req.headers.cookie",
            'res.headers["set-cookie"]'
        ]
    },
    bodyLimit: 1024 * 1024,
    ajv: {
        customOptions: {
            coerceTypes: false
        }
    }
});

async function start() {
    try {
        // Cookie support
        await app.register(cookie);

        // Rate limiting
        await app.register(rateLimit, {
            global: true,
            max: 120,
            timeWindow: "1 minute"
        });

        // Initialize workspace identity
        app.decorateRequest("workspaceId", null);

        // Authenticate protected API routes
        app.addHook("onRequest", async (req, reply) => {
            const path = req.url.split("?")[0];

            // Authentication endpoints manage
            // their own session requirements
            const publicAuthRoute =
                (
                    req.method === "POST" &&
                    (
                        path === "/api/auth/register" ||
                        path === "/api/auth/login" ||
                        path === "/api/auth/logout" ||
                        path === "/api/auth/demo"
                    )
                ) ||
                (
                    req.method === "GET" &&
                    path === "/api/auth/me"
                );

            if (publicAuthRoute) {
                return;
            }

            // Protect application APIs
            if (
                path === "/api" ||
                path.startsWith("/api/")
            ) {
                return authenticateWorkspace(
                    req,
                    reply
                );
            }
        });

        // Public home route
        app.get("/", async () => {
            return {
                message: "Welcome to EventRelay"
            };
        });

        // Public health check
        app.get("/health", async (req, reply) => {
            try {
                await prisma.$queryRaw`SELECT 1`;

                return {
                    status: "healthy",
                    service: "EventRelay",
                    timestamp: new Date().toISOString()
                };
            }

            catch (error) {
                req.log.error(error);

                return reply.code(503).send({
                    status: "unhealthy",
                    service: "EventRelay"
                });
            }
        });

        // Register application routes
        await app.register(authRoutes);
        await app.register(destinationRoutes);
        await app.register(eventRoutes);
        await app.register(deliveryRoutes);
        await app.register(apiKeyRoutes);
        await app.register(demoRoutes);

        // Database cleanup
        app.addHook("onClose", async () => {
            await prisma.$disconnect();
        });

        // Verify database connectivity
        await prisma.$connect();
        await prisma.$queryRaw`SELECT 1`;

        app.log.info(
            "PostgreSQL connected successfully"
        );

        // Start HTTP server
        await app.listen({
            port: 3000,
            host: process.env.APP_HOST || "127.0.0.1"
        });
    }

    catch (error) {
        app.log.error(error);
        await prisma.$disconnect();
        process.exit(1);
    }
}

let shuttingDown = false;

async function shutdown() {
    if (shuttingDown) return;

    shuttingDown = true;

    try {
        await app.close();
    }

    catch (error) {
        app.log.error(error);
        process.exitCode = 1;
    }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

start();
