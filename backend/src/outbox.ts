
import { prisma } from "./db.js";
import { deliveryQueue } from "./queue.js";
import { setTimeout as sleep } from "node:timers/promises";

let running = true;

async function publishPendingJobs() {
    const records = await prisma.outbox.findMany({
        where: {
            publishedAt: null,
            availableAt: {
                lte: new Date()
            }
        },
        include: {
            delivery: true
        },
        orderBy: {
            createdAt: "asc"
        },
        take: 50
    });

    for (const record of records) {
        if (!running) break;

        try {
            const replayCount = record.delivery.replayCount;

            const jobId = replayCount === 0
                ? record.deliveryId
                : `${record.deliveryId}-replay-${replayCount}`;

            await deliveryQueue.add(
                "deliver-webhook",
                {
                    deliveryId: record.deliveryId,
                    replayCount
                },
                {
                    jobId,
                    attempts: record.delivery.maxAttempts,
                    backoff: {
                        type: "exponential",
                        delay: 2000
                    },
                    removeOnComplete: false,
                    removeOnFail: false
                }
            );

            await prisma.outbox.updateMany({
                where: {
                    id: record.id,
                    publishedAt: null
                },
                data: {
                    publishedAt: new Date()
                }
            });

            console.log("Job published:", jobId);
        }
        catch (error) {
            console.error("Publishing failed:", error);
        }
    }
}

async function start() {
    try {
        await prisma.$connect();
        await deliveryQueue.waitUntilReady();

        console.log("Outbox publisher started");

        while (running) {
            try {
                await publishPendingJobs();
            }
            catch (error) {
                console.error("Outbox error:", error);
            }

            await sleep(2000);
        }
    }
    catch (error) {
        console.error("Outbox startup error:", error);
        process.exitCode = 1;
    }
    finally {
        await deliveryQueue.close();
        await prisma.$disconnect();
    }
}

function shutdown() {
    running = false;
    console.log("Stopping outbox publisher...");
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

start();
