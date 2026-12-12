
import { prisma } from "./db.js";
import { deliveryQueue } from "./queue.js";
import { setTimeout as sleep } from "node:timers/promises";

const CHECK_INTERVAL = 15000;
const GRACE_PERIOD = 60000;

let running = true;

async function reconcileDeliveries() {
    const cutoff = new Date(Date.now() - GRACE_PERIOD);

    let lastId = "";

    while (running) {
        const records = await prisma.outbox.findMany({
            where: {
                id: { gt: lastId },
                publishedAt: { lte: cutoff },
                delivery: {
                    status: {
                        in: ["PENDING", "PROCESSING", "RETRYING"]
                    },
                    updatedAt: { lte: cutoff }
                }
            },
            include: {
                delivery: true
            },
            orderBy: {
                id: "asc"
            },
            take: 100
        });

        if (records.length === 0) break;

        for (const record of records) {
            if (!running) return;

            const delivery = record.delivery;

            const jobId =
                delivery.replayCount === 0
                    ? delivery.id
                    : `${delivery.id}-replay-${delivery.replayCount}`;

            const state =
                await deliveryQueue.getJobState(jobId);

            // Existing runnable jobs need no intervention.
            if (
                state !== "unknown" &&
                state !== "failed" &&
                state !== "completed"
            ) {
                continue;
            }

            const attemptsUsed =
                delivery.attemptCount -
                delivery.cycleStartAttempt;

            const canRecover =
                state === "unknown" &&
                attemptsUsed < delivery.maxAttempts;

            const changed = await prisma.$transaction(
                async (tx) => {
                    // Avoid overwriting a newer delivery state.
                    const updated =
                        await tx.delivery.updateMany({
                            where: {
                                id: delivery.id,
                                status: delivery.status,
                                replayCount: delivery.replayCount,
                                updatedAt: delivery.updatedAt
                            },
                            data: {
                                status: canRecover
                                    ? "PENDING"
                                    : "DEAD_LETTER",

                                nextAttemptAt: null,

                                lastError: canRecover
                                    ? "Missing queue job recovered"
                                    : `Queue reconciliation: ${state}`
                            }
                        });

                    if (updated.count !== 1) {
                        return false;
                    }

                    if (canRecover) {
                        const reopened =
                            await tx.outbox.updateMany({
                                where: {
                                    id: record.id,
                                    publishedAt: record.publishedAt
                                },
                                data: {
                                    publishedAt: null,
                                    availableAt: new Date()
                                }
                            });

                        if (reopened.count !== 1) {
                            throw new Error(
                                "Outbox changed during recovery"
                            );
                        }
                    }

                    return true;
                }
            );

            if (changed) {
                console.log(
                    canRecover
                        ? "Recovered missing job:"
                        : "Reconciled dead-letter delivery:",
                    delivery.id
                );
            }
        }

        lastId = records[records.length - 1]!.id;
    }
}

async function start() {
    try {
        await prisma.$connect();
        await deliveryQueue.waitUntilReady();

        console.log("Recovery service started");

        while (running) {
            try {
                await reconcileDeliveries();
            }
            catch (error) {
                console.error("Recovery error:", error);
            }

            if (running) {
                await sleep(CHECK_INTERVAL);
            }
        }
    }
    catch (error) {
        console.error("Recovery startup failed:", error);
        process.exitCode = 1;
    }
    finally {
        await deliveryQueue.close();
        await prisma.$disconnect();
    }
}

function shutdown() {
    running = false;
    console.log("Stopping recovery service...");
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

start();
