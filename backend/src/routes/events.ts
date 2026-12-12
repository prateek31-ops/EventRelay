
import type { FastifyPluginAsync } from "fastify";
import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import { isDeepStrictEqual } from "node:util";
import { getWorkspaceId } from "../workspace-auth.js";

import {
    LIMITS,
    getWorkspaceLimits,
    WorkspaceLimitError
} from "../limits.js";

interface IncomingEvent {
    id: string;
    event: string;
    data: Prisma.InputJsonObject;
}

const eventSchema = {
    type: "object",
    required: ["id", "event", "data"],
    properties: {
        id: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            pattern: "\\S"
        },
        event: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            pattern: "\\S"
        },
        data: {
            type: "object",
            additionalProperties: true
        }
    }
};

const eventRoutes: FastifyPluginAsync = async (app) => {

    // ==============================
    // CREATE EVENT
    // ==============================

    app.post<{ Body: IncomingEvent }>(
        "/api/events",
        {
            onRequest: async (req, reply) => {
                const contentType = req.headers["content-type"]
                    ?.split(";")[0]
                    ?.trim()
                    .toLowerCase();

                if (contentType !== "application/json") {
                    return reply.code(415).send({
                        message: "Only JSON requests are supported"
                    });
                }
            },
            schema: {
                body: eventSchema
            }
        },

        async (req, res) => {
            const workspaceId = getWorkspaceId(req);
            const event = req.body;

            // Check maximum payload size
            const payloadSize = Buffer.byteLength(
                JSON.stringify(event.data),
                "utf8"
            );

            if (payloadSize > LIMITS.MAX_PAYLOAD_BYTES) {
                return res.code(413).send({
                    message: "Event payload exceeds the 16 KB limit"
                });
            }

            try {
                const result = await prisma.$transaction(
                    async (tx) => {

                        // Serialize event creation within
                        // the current workspace
                        await tx.$queryRaw`
                            SELECT "id"
                            FROM "Workspace"
                            WHERE "id" = ${workspaceId}
                            FOR UPDATE
                        `;

                        // Retrieve workspace information
                        const workspace =
                            await tx.workspace.findUniqueOrThrow({
                                where: {
                                    id: workspaceId
                                }
                            });

                        // Determine workspace resource limits
                        const limits = getWorkspaceLimits(
                            workspace.isDemo
                        );

                        // Count existing events
                        const eventCount = await tx.event.count({
                            where: {
                                workspaceId
                            }
                        });

                        // Enforce workspace event quota
                        if (eventCount >= limits.MAX_EVENTS) {

                            // Existing event IDs must still
                            // support duplicate detection
                            const existing =
                                await tx.event.findUnique({
                                    where: {
                                        workspaceId_sourceEventId: {
                                            workspaceId,
                                            sourceEventId: event.id
                                        }
                                    },
                                    select: {
                                        id: true
                                    }
                                });

                            if (!existing) {
                                throw new WorkspaceLimitError(
                                    `Workspace event limit reached (${limits.MAX_EVENTS} events).`
                                );
                            }
                        }

                        // Find enabled destinations belonging
                        // only to the current workspace
                        const destinations =
                            await tx.destination.findMany({
                                where: {
                                    workspaceId,
                                    enabled: true
                                },
                                select: {
                                    id: true
                                }
                            });

                        // Atomically create the event,
                        // deliveries and outbox records
                        return tx.event.create({
                            data: {
                                workspace: {
                                    connect: {
                                        id: workspaceId
                                    }
                                },

                                sourceEventId: event.id,
                                event: event.event,
                                data: event.data,

                                deliveries: {
                                    create: destinations.map(
                                        (destination) => ({
                                            destination: {
                                                connect: {
                                                    id: destination.id
                                                }
                                            },

                                            outbox: {
                                                create: {}
                                            }
                                        })
                                    )
                                }
                            },

                            include: {
                                deliveries: true
                            }
                        });
                    },
                    {
                        isolationLevel:
                            Prisma.TransactionIsolationLevel.ReadCommitted
                    }
                );

                return res.code(201).send({
                    message: "Event stored successfully",
                    event: result,
                    deliveryCount: result.deliveries.length
                });
            }

            catch (error) {

                // Handle workspace resource limits
                if (error instanceof WorkspaceLimitError) {
                    return res.code(429).send({
                        message: error.message
                    });
                }

                // Handle duplicate event IDs
                if (
                    error instanceof
                    Prisma.PrismaClientKnownRequestError &&
                    error.code === "P2002"
                ) {
                    const existingEvent =
                        await prisma.event.findUnique({
                            where: {
                                workspaceId_sourceEventId: {
                                    workspaceId,
                                    sourceEventId: event.id
                                }
                            },
                            include: {
                                deliveries: true
                            }
                        });

                    if (existingEvent) {

                        const isSameEvent =
                            existingEvent.event === event.event &&
                            isDeepStrictEqual(
                                existingEvent.data,
                                event.data
                            );

                        // Reject conflicting event content
                        if (!isSameEvent) {
                            return res.code(409).send({
                                message:
                                    "Event ID already exists with different content"
                            });
                        }

                        // Return existing event without
                        // creating duplicate deliveries
                        return res.code(200).send({
                            message: "Event already exists",
                            event: existingEvent,
                            deliveryCount:
                                existingEvent.deliveries.length
                        });
                    }
                }

                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to store event"
                });
            }
        }
    );

    // ==============================
    // LIST WORKSPACE EVENTS
    // ==============================

    app.get("/api/events", async (req, res) => {
        const workspaceId = getWorkspaceId(req);

        try {
            const events = await prisma.event.findMany({
                where: {
                    workspaceId
                },

                orderBy: {
                    createdAt: "desc"
                },

                take: 100,

                include: {
                    _count: {
                        select: {
                            deliveries: true
                        }
                    }
                }
            });

            return {
                count: events.length,
                events
            };
        }

        catch (error) {
            req.log.error(error);

            return res.code(500).send({
                message: "Failed to retrieve events"
            });
        }
    });
};

export default eventRoutes;
