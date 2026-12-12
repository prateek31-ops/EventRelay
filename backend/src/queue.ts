import "dotenv/config";
import { Queue } from "bullmq";

export const QUEUE_NAME = "webhook-deliveries";

export interface DeliveryJob {
    deliveryId: string;
    replayCount?: number;
}

export const redisConnection = {
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: Number(process.env.REDIS_PORT || 6379)
};

export const deliveryQueue = new Queue<DeliveryJob>(
    QUEUE_NAME,
    {
        connection: {
            ...redisConnection,
            maxRetriesPerRequest: 1
        }
    }
);

deliveryQueue.on("error", (error) => {
    console.error("Queue error:", error.message);
});