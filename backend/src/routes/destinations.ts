
import type {
    FastifyPluginAsync,
    FastifyRequest,
    FastifyReply
} from "fastify";

import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import { getWorkspaceId } from "../workspace-auth.js";

const ALLOWED_DESTINATION =
    "http://127.0.0.1:4000/webhook";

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

    // ==============================
    // CREATE DESTINATION
    // ==============================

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
            const workspaceId = getWorkspaceId(req);
            const { name, url } = req.body;

            // Restrict outbound delivery to
            // the controlled demonstration receiver
            if (url.trim() !== ALLOWED_DESTINATION) {
                return res.code(400).send({
                    message:
                        "Only the demonstration receiver is currently supported",
                    allowedUrl: ALLOWED_DESTINATION
                });
            }

            try {
                const destination =
                    await prisma.destination.create({
                        data: {
                            workspaceId,
                            name: name.trim(),
                            url: ALLOWED_DESTINATION
                        }
                    });

                return res.code(201).send({
                    message:
                        "Destination created successfully",
                    destination
                });
            }

            catch (error) {
                if (
                    error instanceof
                    Prisma.PrismaClientKnownRequestError &&
                    error.code === "P2002"
                ) {
                    return res.code(409).send({
                        message:
                            "Destination already exists in this workspace"
                    });
                }

                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to create destination"
                });
            }
        }
    );

    // ==============================
    // LIST WORKSPACE DESTINATIONS
    // ==============================

    app.get("/api/destinations", async (req, res) => {
        const workspaceId = getWorkspaceId(req);

        try {
            const destinations =
                await prisma.destination.findMany({
                    where: {
                        workspaceId
                    },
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

    // ==============================
    // GET DESTINATION DETAILS
    // ==============================

    app.get<{ Params: DestinationParams }>(
        "/api/destinations/:id",

        async (req, res) => {
            const workspaceId = getWorkspaceId(req);

            try {
                const destination =
                    await prisma.destination.findUnique({
                        where: {
                            id: req.params.id,
                            workspaceId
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

    // ==============================
    // ENABLE OR DISABLE DESTINATION
    // ==============================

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
            const workspaceId = getWorkspaceId(req);

            try {
                const destination =
                    await prisma.destination.update({
                        where: {
                            id: req.params.id,
                            workspaceId
                        },
                        data: {
                            enabled: req.body.enabled
                        }
                    });

                return {
                    message:
                        "Destination updated successfully",
                    destination
                };
            }

            catch (error) {
                if (
                    error instanceof
                    Prisma.PrismaClientKnownRequestError &&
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
