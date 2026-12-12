import { signedWebhookFetch } from "./security.js";
import { Worker, UnrecoverableError } from "bullmq";
import { prisma } from "./db.js";
import {
    QUEUE_NAME,
    redisConnection,
    deliveryQueue
} from "./queue.js";

import type { DeliveryJob } from "./queue.js";

const REQUEST_TIMEOUT = 10000;
const BACKOFF_DELAY = 2000;

const worker = new Worker<DeliveryJob>(
    QUEUE_NAME,

    async (job) => {
        const deliveryId = job.data.deliveryId;
        const replayCount = job.data.replayCount ?? 0;

        const delivery = await prisma.delivery.findUnique({
            where: { id: deliveryId },
            include: {
                event: true,
                destination: true
            }
        });

        if (!delivery) {
            throw new UnrecoverableError("Delivery not found");
        }

        // Ignore obsolete jobs from previous replay cycles
        if (delivery.replayCount !== replayCount) {
            return { message: "Obsolete delivery job" };
        }

        if (delivery.status === "SUCCEEDED") {
            return { message: "Already delivered" };
        }

        if (delivery.status === "DEAD_LETTER") {
            throw new UnrecoverableError(
                "Delivery is in dead-letter state"
            );
        }

        async function stopDelivery(
            message: string
        ): Promise<never> {
            await prisma.delivery.updateMany({
                where: {
                    id: deliveryId,
                    replayCount
                },
                data: {
                    status: "DEAD_LETTER",
                    lastError: message,
                    nextAttemptAt: null
                }
            });

            throw new UnrecoverableError(message);
        }

        if (!delivery.destination.enabled) {
            await stopDelivery("Destination is disabled");
        }

        // Local development safety restriction
        if (
            delivery.destination.url !==
            "http://127.0.0.1:4000/webhook"
        ) {
            await stopDelivery(
                "Only the local test receiver is currently allowed"
            );
        }

        const attemptsInCycle =
            delivery.attemptCount -
            delivery.cycleStartAttempt;

        if (attemptsInCycle >= delivery.maxAttempts) {
            await stopDelivery("Maximum attempts exhausted");
        }

        const processing = await prisma.delivery.update({
            where: {
                id: deliveryId,
                replayCount
            },
            data: {
                status: "PROCESSING",
                attemptCount: {
                    increment: 1
                },
                nextAttemptAt: null
            }
        });

        const attemptNumber = processing.attemptCount;
        const cycleAttempt =
            attemptNumber - delivery.cycleStartAttempt;

        const startTime = Date.now();

        let success = false;
        let statusCode: number | null = null;
        let errorMessage: string | null = null;

        const payload = {
            id: delivery.event.sourceEventId,
            event: delivery.event.event,
            data: delivery.event.data,
            createdAt: delivery.event.createdAt
        };

        try {
            const response = await signedWebhookFetch(
                delivery.destination.url,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-EventRelay-Event-Id":
                            delivery.event.sourceEventId,
                        "X-EventRelay-Delivery-Id":
                            deliveryId,
                        "X-EventRelay-Attempt":
                            String(attemptNumber),
                        "X-EventRelay-Replay":
                            String(replayCount)
                    },
                    body: JSON.stringify(payload),
                    signal: AbortSignal.timeout(
                        REQUEST_TIMEOUT
                    ),
                    redirect: "error"
                }
            );

            statusCode = response.status;
            success = response.ok;

            if (!success) {
                errorMessage = `HTTP ${response.status}`;
            }

            await response.body?.cancel().catch(() => { });
        }
        catch (error) {
            errorMessage =
                error instanceof Error
                    ? error.message
                    : "Unknown delivery error";
        }

        const durationMs = Date.now() - startTime;

        const finalAttempt =
            cycleAttempt >= delivery.maxAttempts ||
            job.attemptsMade + 1 >=
            (job.opts.attempts ?? 1);

        const nextAttemptAt =
            !success && !finalAttempt
                ? new Date(
                    Date.now() +
                    BACKOFF_DELAY *
                    Math.pow(2, job.attemptsMade)
                )
                : null;

        await prisma.$transaction([
            prisma.deliveryAttempt.create({
                data: {
                    deliveryId,
                    attemptNumber,
                    success,
                    statusCode,
                    error: errorMessage,
                    durationMs
                }
            }),

            prisma.delivery.update({
                where: {
                    id: deliveryId,
                    replayCount
                },
                data: {
                    status: success
                        ? "SUCCEEDED"
                        : finalAttempt
                            ? "DEAD_LETTER"
                            : "RETRYING",

                    deliveredAt:
                        success ? new Date() : null,

                    lastError:
                        success ? null : errorMessage,

                    nextAttemptAt
                }
            })
        ]);

        if (success) {
            console.log(
                `Delivered ${deliveryId} on attempt ${attemptNumber}`
            );

            return {
                deliveryId,
                statusCode,
                durationMs
            };
        }

        console.error(
            `Delivery ${deliveryId} failed on attempt ${attemptNumber}: ${errorMessage}`
        );

        if (finalAttempt) {
            throw new UnrecoverableError(
                errorMessage || "Attempts exhausted"
            );
        }

        throw new Error(
            errorMessage || "Webhook delivery failed"
        );
    },

    {
        connection: {
            ...redisConnection,
            maxRetriesPerRequest: null
        },
        concurrency: 5
    }
);

worker.on("ready", () => {
    console.log("Webhook delivery worker started");
});

worker.on("completed", (job) => {
    console.log("Job completed:", job.id);
});

worker.on("failed", (job, error) => {
    console.error(
        "Job failed:",
        job?.id,
        error.message
    );
});

worker.on("error", (error) => {
    console.error("Worker error:", error);
});

let shuttingDown = false;

async function shutdown() {
    if (shuttingDown) return;

    shuttingDown = true;

    try {
        await worker.close();
        await deliveryQueue.close();
        await prisma.$disconnect();
    }
    catch (error) {
        console.error("Shutdown error:", error);
        process.exitCode = 1;
    }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
