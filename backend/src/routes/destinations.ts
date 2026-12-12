
import type {
    FastifyPluginAsync,
    FastifyRequest,
    FastifyReply
} from "fastify";

import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";

interface CreateDestinationBody {
    name: string;
    url: string;
}

interface UpdateDestinationBody {
    enabled: boolean;
}

interface DestinationParams {
    id: string;
}

async function requireJson(
    req: FastifyRequest,
    reply: FastifyReply
) {
    const contentType = req.headers["content-type"]
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();

    if (contentType !== "application/json") {
        return reply.code(415).send({
            message: "Only JSON requests are supported"
        });
    }
}

const destinationRoutes: FastifyPluginAsync = async (app) => {

    // Register a destination
    app.post<{ Body: CreateDestinationBody }>(
        "/api/destinations",
        {
            onRequest: requireJson,
            schema: {
                body: {
                    type: "object",
                    required: ["name", "url"],
                    additionalProperties: false,
                    properties: {
                        name: {
                            type: "string",
                            minLength: 1,
                            maxLength: 100,
                            pattern: "\\S"
                        },
                        url: {
                            type: "string",
                            minLength: 1,
                            maxLength: 2048
                        }
                    }
                }
            }
        },
        async (req, res) => {
            const { name, url } = req.body;

            let parsedUrl: URL;

            try {
                parsedUrl = new URL(url);
            }
            catch {
                return res.code(400).send({
                    message: "Invalid destination URL"
                });
            }

            if (
                !["http:", "https:"].includes(parsedUrl.protocol) ||
                parsedUrl.username ||
                parsedUrl.password ||
                parsedUrl.hash
            ) {
                return res.code(400).send({
                    message: "Invalid webhook endpoint"
                });
            }

            try {
                const destination =
                    await prisma.destination.create({
                        data: {
                            name: name.trim(),
                            url: parsedUrl.href
                        }
                    });

                return res.code(201).send({
                    message: "Destination created successfully",
                    destination
                });
            }
            catch (error) {
                if (
                    error instanceof Prisma.PrismaClientKnownRequestError &&
                    error.code === "P2002"
                ) {
                    return res.code(409).send({
                        message: "Destination already exists"
                    });
                }

                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to create destination"
                });
            }
        }
    );

    // Get registered destinations
    app.get("/api/destinations", async (req, res) => {
        try {
            const destinations =
                await prisma.destination.findMany({
                    orderBy: {
                        createdAt: "desc"
                    },
                    take: 100
                });

            return {
                count: destinations.length,
                destinations
            };
        }
        catch (error) {
            req.log.error(error);

            return res.code(500).send({
                message: "Failed to retrieve destinations"
            });
        }
    });

    // Get a particular destination
    app.get<{ Params: DestinationParams }>(
        "/api/destinations/:id",
        async (req, res) => {
            try {
                const destination =
                    await prisma.destination.findUnique({
                        where: {
                            id: req.params.id
                        }
                    });

                if (!destination) {
                    return res.code(404).send({
                        message: "Destination not found"
                    });
                }

                return destination;
            }
            catch (error) {
                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to retrieve destination"
                });
            }
        }
    );

    // Enable or disable a destination
    app.patch<{
        Params: DestinationParams;
        Body: UpdateDestinationBody;
    }>(
        "/api/destinations/:id",
        {
            onRequest: requireJson,
            schema: {
                body: {
                    type: "object",
                    required: ["enabled"],
                    additionalProperties: false,
                    properties: {
                        enabled: {
                            type: "boolean"
                        }
                    }
                }
            }
        },
        async (req, res) => {
            try {
                const destination =
                    await prisma.destination.update({
                        where: {
                            id: req.params.id
                        },
                        data: {
                            enabled: req.body.enabled
                        }
                    });

                return {
                    message: "Destination updated successfully",
                    destination
                };
            }
            catch (error) {
                if (
                    error instanceof Prisma.PrismaClientKnownRequestError &&
                    error.code === "P2025"
                ) {
                    return res.code(404).send({
                        message: "Destination not found"
                    });
                }

                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to update destination"
                });
            }
        }
    );
};

export default destinationRoutes;
