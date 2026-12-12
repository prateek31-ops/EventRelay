
import "dotenv/config";

import { prisma } from "./db.js";
import { Prisma } from "./generated/prisma/client.js";
import { setTimeout as sleep } from "node:timers/promises";

const CLEANUP_INTERVAL = 5 * 60 * 1000;
const GRACE_PERIOD = 60 * 60 * 1000;
const BATCH_SIZE = 20;

const controller = new AbortController();


// ========================================
// Remove expired login sessions
// ========================================

async function cleanupExpiredSessions() {

    const result = await prisma.session.deleteMany({
        where: {
            expiresAt: {
                lte: new Date()
            }
        }
    });

    if (result.count > 0) {
        console.log(
            `Removed ${result.count} expired session(s)`
        );
    }
}


// ========================================
// Delete an expired demo workspace
// ========================================

async function deleteDemoWorkspace(
    workspaceId: string,
    cutoff: Date
): Promise<boolean> {

    return prisma.$transaction(
        async (tx) => {

            // Prevent concurrent workspace mutations
            await tx.$queryRaw`
                SELECT "id"
                FROM "Workspace"
                WHERE "id" = ${workspaceId}
                FOR UPDATE
            `;

            const workspace =
                await tx.workspace.findFirst({
                    where: {
                        id: workspaceId,
                        isDemo: true,

                        expiresAt: {
                            lte: cutoff
                        },

                        user: {
                            is: null
                        }
                    }
                });

            // Never delete registered workspaces
            if (!workspace) {
                return false;
            }

            // Retrieve related deliveries
            const deliveries =
                await tx.delivery.findMany({
                    where: {
                        OR: [
                            {
                                event: {
                                    workspaceId
                                }
                            },
                            {
                                destination: {
                                    workspaceId
                                }
                            }
                        ]
                    },

                    select: {
                        id: true,
                        status: true,
                        updatedAt: true,

                        event: {
                            select: {
                                workspaceId: true
                            }
                        },

                        destination: {
                            select: {
                                workspaceId: true
                            }
                        }
                    }
                });

            // Preserve unfinished deliveries
            // and reject inconsistent ownership
            const unsafeToDelete = deliveries.some(
                delivery =>

                    delivery.event.workspaceId !==
                    workspaceId ||

                    delivery.destination.workspaceId !==
                    workspaceId ||

                    (
                        delivery.status !== "SUCCEEDED" &&
                        delivery.status !== "DEAD_LETTER"
                    ) ||

                    delivery.updatedAt > cutoff
            );

            if (unsafeToDelete) {
                return false;
            }

            const deliveryIds = deliveries.map(
                delivery => delivery.id
            );

            // Delete dependent records first
            await tx.deliveryAttempt.deleteMany({
                where: {
                    deliveryId: {
                        in: deliveryIds
                    }
                }
            });

            await tx.outbox.deleteMany({
                where: {
                    deliveryId: {
                        in: deliveryIds
                    }
                }
            });

            await tx.delivery.deleteMany({
                where: {
                    id: {
                        in: deliveryIds
                    }
                }
            });

            // Delete workspace events
            await tx.event.deleteMany({
                where: {
                    workspaceId
                }
            });

            // Delete workspace destinations
            await tx.destination.deleteMany({
                where: {
                    workspaceId
                }
            });

            // Delete workspace credentials
            await tx.session.deleteMany({
                where: {
                    workspaceId
                }
            });

            await tx.apiKey.deleteMany({
                where: {
                    workspaceId
                }
            });

            // Finally delete the demo workspace
            await tx.workspace.delete({
                where: {
                    id: workspaceId
                }
            });

            return true;
        },
        {
            isolationLevel:
                Prisma.TransactionIsolationLevel.ReadCommitted
        }
    );
}


// ========================================
// Find expired demo workspaces
// ========================================

async function cleanupDemoWorkspaces() {

    const cutoff = new Date(
        Date.now() - GRACE_PERIOD
    );

    let lastId = "";

    while (!controller.signal.aborted) {

        const workspaces =
            await prisma.workspace.findMany({
                where: {
                    id: {
                        gt: lastId
                    },

                    isDemo: true,

                    expiresAt: {
                        lte: cutoff
                    },

                    user: {
                        is: null
                    }
                },

                select: {
                    id: true
                },

                orderBy: {
                    id: "asc"
                },

                take: BATCH_SIZE
            });

        if (workspaces.length === 0) {
            break;
        }

        for (const workspace of workspaces) {

            if (controller.signal.aborted) {
                return;
            }

            try {
                const deleted =
                    await deleteDemoWorkspace(
                        workspace.id,
                        cutoff
                    );

                if (deleted) {
                    console.log(
                        "Removed expired demo workspace:",
                        workspace.id
                    );
                }
            }

            catch (error) {
                console.error(
                    "Workspace cleanup failed:",
                    workspace.id,
                    error
                );
            }
        }

        lastId =
            workspaces[workspaces.length - 1]!.id;
    }
}


// ========================================
// Main cleanup cycle
// ========================================

async function runCleanup() {

    await cleanupExpiredSessions();

    await cleanupDemoWorkspaces();
}


// ========================================
// Start cleanup service
// ========================================

async function start() {

    try {
        await prisma.$connect();

        console.log(
            "EventRelay cleanup service started"
        );

        while (!controller.signal.aborted) {

            try {
                await runCleanup();
            }

            catch (error) {
                console.error(
                    "Cleanup cycle failed:",
                    error
                );
            }

            if (controller.signal.aborted) {
                break;
            }

            try {
                await sleep(
                    CLEANUP_INTERVAL,
                    undefined,
                    {
                        signal: controller.signal
                    }
                );
            }

            catch (error) {

                if (!controller.signal.aborted) {
                    throw error;
                }
            }
        }
    }

    catch (error) {
        console.error(
            "Cleanup service failed:",
            error
        );

        process.exitCode = 1;
    }

    finally {
        await prisma.$disconnect();

        console.log(
            "Cleanup service stopped"
        );
    }
}


// ========================================
// Graceful shutdown
// ========================================

function shutdown() {

    if (controller.signal.aborted) {
        return;
    }

    console.log(
        "Stopping cleanup service..."
    );

    controller.abort();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

void start();
