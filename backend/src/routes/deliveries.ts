
import type { FastifyPluginAsync } from "fastify";
import { prisma } from "../db.js";
import { getWorkspaceId } from "../workspace-auth.js";
import { getWorkspaceLimits } from "../limits.js";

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

// Restrict delivery access to the authenticated workspace
function workspaceFilter(workspaceId: string) {
    return {
        event: {
            workspaceId
        },
        destination: {
            workspaceId
        }
    };
}

const deliveryRoutes: FastifyPluginAsync = async (app) => {

    // ==============================
    // LIST WORKSPACE DELIVERIES
    // ==============================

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
            const workspaceId = getWorkspaceId(req);

            try {
                const deliveries =
                    await prisma.delivery.findMany({
                        where: {
                            ...workspaceFilter(workspaceId),

                            ...(req.query.status
                                ? { status: req.query.status }
                                : {})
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

    // ==============================
    // DELIVERY DETAILS AND HISTORY
    // ==============================

    app.get<{ Params: DeliveryParams }>(
        "/api/deliveries/:id",

        async (req, res) => {
            const workspaceId = getWorkspaceId(req);

            try {
                const delivery =
                    await prisma.delivery.findFirst({
                        where: {
                            id: req.params.id,
                            ...workspaceFilter(workspaceId)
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

    // ==============================
    // REPLAY DEAD-LETTER DELIVERY
    // ==============================

    app.post<{ Params: DeliveryParams }>(
        "/api/deliveries/:id/replay",

        async (req, res) => {
            const workspaceId = getWorkspaceId(req);
            const deliveryId = req.params.id;

            try {
                const result = await prisma.$transaction(
                    async (tx) => {

                        const workspace =
                            await tx.workspace.findUniqueOrThrow({
                                where: {
                                    id: workspaceId
                                }
                            });

                        const limits = getWorkspaceLimits(
                            workspace.isDemo
                        );

                        const delivery =
                            await tx.delivery.findFirst({
                                where: {
                                    id: deliveryId,
                                    ...workspaceFilter(workspaceId)
                                },

                                include: {
                                    destination: true
                                }
                            });

                        if (!delivery) {
                            return {
                                result: "NOT_FOUND"
                            } as const;
                        }

                        if (delivery.status !== "DEAD_LETTER") {
                            return {
                                result: "INVALID_STATUS"
                            } as const;
                        }

                        if (!delivery.destination.enabled) {
                            return {
                                result: "DISABLED"
                            } as const;
                        }

                        // Enforce replay limit
                        if (
                            delivery.replayCount >=
                            limits.MAX_REPLAYS
                        ) {
                            return {
                                result: "LIMIT_REACHED",
                                maxReplays: limits.MAX_REPLAYS
                            } as const;
                        }

                        // Prevent simultaneous duplicate replays
                        const updated =
                            await tx.delivery.updateMany({
                                where: {
                                    id: deliveryId,
                                    ...workspaceFilter(workspaceId),

                                    status: "DEAD_LETTER",

                                    replayCount: {
                                        equals: delivery.replayCount,
                                        lt: limits.MAX_REPLAYS
                                    }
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
                            return {
                                result: "INVALID_STATUS"
                            } as const;
                        }

                        // Remove the previous outbox record
                        await tx.outbox.deleteMany({
                            where: {
                                deliveryId
                            }
                        });

                        // Schedule the new delivery cycle
                        await tx.outbox.create({
                            data: {
                                deliveryId
                            }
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

                if (result.result === "LIMIT_REACHED") {
                    return res.code(429).send({
                        message:
                            `Replay limit reached (${result.maxReplays} replays per delivery).`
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

    // ==============================
    // WORKSPACE DASHBOARD STATISTICS
    // ==============================

    app.get("/api/stats", async (req, res) => {
        const workspaceId = getWorkspaceId(req);
        const deliveryFilter = workspaceFilter(workspaceId);

        try {
            const [
                totalEvents,
                totalDestinations,
                enabledDestinations,
                totalAttempts,
                grouped
            ] = await prisma.$transaction([

                prisma.event.count({
                    where: {
                        workspaceId
                    }
                }),

                prisma.destination.count({
                    where: {
                        workspaceId
                    }
                }),

                prisma.destination.count({
                    where: {
                        workspaceId,
                        enabled: true
                    }
                }),

                prisma.deliveryAttempt.count({
                    where: {
                        delivery: deliveryFilter
                    }
                }),

                prisma.delivery.groupBy({
                    by: ["status"],
                    where: deliveryFilter,

                    _count: {
                        _all: true
                    }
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
