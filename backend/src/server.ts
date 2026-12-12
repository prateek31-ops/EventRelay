
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";

import { prisma } from "./db.js";
import { isValidApiKey } from "./security.js";

import destinationRoutes from "./routes/destinations.js";
import eventRoutes from "./routes/events.js";
import deliveryRoutes from "./routes/deliveries.js";

const app = Fastify({
    logger: {
        redact: [
            "req.headers.authorization",
            "req.headers.x-api-key"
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

        // Rate limiting
        await app.register(rateLimit, {
            global: true,
            max: 120,
            timeWindow: "1 minute"
        });

        // Protect all API routes
        app.addHook("onRequest", async (req, res) => {
            const path = req.url.split("?")[0];

            if (
                path === "/api" ||
                path.startsWith("/api/")
            ) {
                const apiKey = req.headers["x-api-key"];

                if (!isValidApiKey(apiKey)) {
                    return res.code(401).send({
                        message: "Unauthorized"
                    });
                }
            }
        });

        // Public home route
        app.get("/", async () => {
            return {
                message: "Welcome to EventRelay"
            };
        });

        // Public health check
        app.get("/health", async (req, res) => {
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

                return res.code(503).send({
                    status: "unhealthy",
                    service: "EventRelay"
                });
            }
        });

        // Register application routes
        app.register(destinationRoutes);
        app.register(eventRoutes);
        app.register(deliveryRoutes);

        app.addHook("onClose", async () => {
            await prisma.$disconnect();
        });

        await prisma.$connect();
        await prisma.$queryRaw`SELECT 1`;

        app.log.info("PostgreSQL connected successfully");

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
