
import type { FastifyPluginAsync } from "fastify";
import { prisma } from "../db.js";

const statuses = [
    "PENDING",
    "PROCESSING",
    "RETRYING",
    "SUCCEEDED",
    "DEAD_LETTER"
] as const;

type DeliveryStatus = typeof statuses[number];

interface DeliveryParams {
    id: string;
}

interface DeliveryQuery {
    status?: DeliveryStatus;
}

const deliveryRoutes: FastifyPluginAsync = async (app) => {

    // List recent deliveries
    app.get<{ Querystring: DeliveryQuery }>(
        "/api/deliveries",
        {
            schema: {
                querystring: {
                    type: "object",
                    properties: {
                        status: {
                            type: "string",
                            enum: [...statuses]
                        }
                    }
                }
            }
        },
        async (req, res) => {
            try {
                const deliveries =
                    await prisma.delivery.findMany({
                        where: {
                            status: req.query.status
                        },
                        include: {
                            event: true,
                            destination: true
                        },
                        orderBy: {
                            createdAt: "desc"
                        },
                        take: 100
                    });

                return {
                    count: deliveries.length,
                    deliveries
                };
            }
            catch (error) {
                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to retrieve deliveries"
                });
            }
        }
    );

    // Get delivery details and attempt history
    app.get<{ Params: DeliveryParams }>(
        "/api/deliveries/:id",
        async (req, res) => {
            try {
                const delivery =
                    await prisma.delivery.findUnique({
                        where: {
                            id: req.params.id
                        },
                        include: {
                            event: true,
                            destination: true,
                            attempts: {
                                orderBy: {
                                    attemptNumber: "asc"
                                }
                            }
                        }
                    });

                if (!delivery) {
                    return res.code(404).send({
                        message: "Delivery not found"
                    });
                }

                return delivery;
            }
            catch (error) {
                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to retrieve delivery"
                });
            }
        }
    );

    // Replay a dead-letter delivery
    app.post<{ Params: DeliveryParams }>(
        "/api/deliveries/:id/replay",
        async (req, res) => {
            const deliveryId = req.params.id;

            try {
                const result = await prisma.$transaction(
                    async (tx) => {
                        const delivery =
                            await tx.delivery.findUnique({
                                where: {
                                    id: deliveryId
                                },
                                include: {
                                    destination: true
                                }
                            });

                        if (!delivery) {
                            return { result: "NOT_FOUND" } as const;
                        }

                        if (delivery.status !== "DEAD_LETTER") {
                            return { result: "INVALID_STATUS" } as const;
                        }

                        if (!delivery.destination.enabled) {
                            return { result: "DISABLED" } as const;
                        }

                        // Conditional update prevents
                        // simultaneous duplicate replays
                        const updated =
                            await tx.delivery.updateMany({
                                where: {
                                    id: deliveryId,
                                    status: "DEAD_LETTER",
                                    replayCount: delivery.replayCount
                                },
                                data: {
                                    status: "PENDING",
                                    replayCount: {
                                        increment: 1
                                    },
                                    cycleStartAttempt:
                                        delivery.attemptCount,
                                    nextAttemptAt: null,
                                    deliveredAt: null,
                                    lastError: null
                                }
                            });

                        if (updated.count !== 1) {
                            return { result: "INVALID_STATUS" } as const;
                        }

                        // Replace the previous outbox record
                        await tx.outbox.deleteMany({
                            where: { deliveryId }
                        });

                        await tx.outbox.create({
                            data: { deliveryId }
                        });

                        return {
                            result: "ACCEPTED",
                            deliveryId,
                            replayCount:
                                delivery.replayCount + 1
                        } as const;
                    }
                );

                if (result.result === "NOT_FOUND") {
                    return res.code(404).send({
                        message: "Delivery not found"
                    });
                }

                if (result.result === "INVALID_STATUS") {
                    return res.code(409).send({
                        message:
                            "Only dead-letter deliveries can be replayed"
                    });
                }

                if (result.result === "DISABLED") {
                    return res.code(409).send({
                        message: "Destination is disabled"
                    });
                }

                return res.code(202).send({
                    message: "Delivery replay scheduled",
                    deliveryId: result.deliveryId,
                    replayCount: result.replayCount
                });
            }
            catch (error) {
                req.log.error(error);

                return res.code(500).send({
                    message: "Failed to replay delivery"
                });
            }
        }
    );

    // Dashboard statistics
    app.get("/api/stats", async (req, res) => {
        try {
            const [
                totalEvents,
                totalDestinations,
                enabledDestinations,
                totalAttempts,
                grouped
            ] = await prisma.$transaction([
                prisma.event.count(),
                prisma.destination.count(),
                prisma.destination.count({
                    where: { enabled: true }
                }),
                prisma.deliveryAttempt.count(),
                prisma.delivery.groupBy({
                    by: ["status"],
                    _count: { _all: true }
                })
            ]);

            const deliveries = {
                PENDING: 0,
                PROCESSING: 0,
                RETRYING: 0,
                SUCCEEDED: 0,
                DEAD_LETTER: 0
            };

            for (const row of grouped) {
                deliveries[row.status] = row._count._all;
            }

            const totalDeliveries =
                Object.values(deliveries).reduce(
                    (sum, count) => sum + count,
                    0
                );

            const completed =
                deliveries.SUCCEEDED +
                deliveries.DEAD_LETTER;

            const successRate =
                completed === 0
                    ? 0
                    : Number(
                        (
                            deliveries.SUCCEEDED /
                            completed * 100
                        ).toFixed(2)
                    );

            return {
                totalEvents,
                totalDestinations,
                enabledDestinations,
                totalDeliveries,
                totalAttempts,
                successRate,
                deliveries
            };
        }
        catch (error) {
            req.log.error(error);

            return res.code(500).send({
                message: "Failed to retrieve statistics"
            });
        }
    });
};

export default deliveryRoutes;
