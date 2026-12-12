
import type { FastifyPluginAsync } from "fastify";
import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import { isDeepStrictEqual } from "node:util";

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

    // Accept an incoming event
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
            const event = req.body;

            try {
                try {
                    const result = await prisma.$transaction(
                        async (tx) => {

                            // Find enabled destinations
                            const destinations =
                                await tx.destination.findMany({
                                    where: {
                                        enabled: true
                                    },
                                    select: {
                                        id: true
                                    }
                                });

                            // Store event, deliveries and outbox
                            const savedEvent =
                                await tx.event.create({
                                    data: {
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

                            return savedEvent;
                        }
                    );

                    return res.code(201).send({
                        message: "Event stored successfully",
                        event: result,
                        deliveryCount: result.deliveries.length
                    });
                }
                catch (error) {
                    if (
                        error instanceof Prisma.PrismaClientKnownRequestError &&
                        error.code === "P2002"
                    ) {
                        const existingEvent =
                            await prisma.event.findUnique({
                                where: {
                                    sourceEventId: event.id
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

                            if (!isSameEvent) {
                                return res.code(409).send({
                                    message:
                                        "Event ID already exists with different content"
                                });
                            }

                            return res.code(200).send({
                                message: "Event already exists",
                                event: existingEvent,
                                deliveryCount:
                                    existingEvent.deliveries.length
                            });
                        }
                    }

                    throw error;
                }
            }
            catch (error) {
                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to store event"
                });
            }
        }
    );

    // List recent events
    app.get("/api/events", async (req, res) => {
        try {
            const events = await prisma.event.findMany({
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
