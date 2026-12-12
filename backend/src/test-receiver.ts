
import http from "node:http";
import { verifyWebhook } from "./security.js";

const PORT = 4000;

const server = http.createServer(async (req, res) => {

    function respond(
        status: number,
        data: Record<string, unknown>
    ) {
        res.writeHead(status, {
            "Content-Type": "application/json"
        });

        return res.end(JSON.stringify(data));
    }

    if (
        req.method === "GET" &&
        req.url === "/health"
    ) {
        return respond(200, {
            status: "healthy",
            service: "Test Receiver"
        });
    }

    if (
        req.method !== "POST" ||
        req.url !== "/webhook"
    ) {
        return respond(404, {
            message: "Not found"
        });
    }

    try {
        const chunks: Buffer[] = [];
        let totalSize = 0;

        for await (const chunk of req) {
            const buffer = Buffer.from(chunk);

            totalSize += buffer.length;

            if (totalSize > 2 * 1024 * 1024) {
                return respond(413, {
                    message: "Payload too large"
                });
            }

            chunks.push(buffer);
        }

        const rawBody = Buffer.concat(chunks);

        // Verify signature before parsing JSON
        const valid = verifyWebhook(
            req.headers["x-eventrelay-timestamp"],
            req.headers["x-eventrelay-signature"],
            rawBody
        );

        if (!valid) {
            console.log("Invalid webhook signature");

            return respond(401, {
                message: "Invalid webhook signature"
            });
        }

        console.log("Webhook signature verified");

        const payload = JSON.parse(
            rawBody.toString("utf8")
        );

        const deliveryId =
            req.headers["x-eventrelay-delivery-id"];

        const attempt = Number(
            req.headers["x-eventrelay-attempt"] || 1
        );

        console.log("\nWebhook received:");
        console.log("Event:", payload.event);
        console.log("Delivery ID:", deliveryId);
        console.log("Attempt:", attempt);

        // Simulate permanent failure
        if (payload.event === "test.fail") {
            return respond(500, {
                message: "Simulated failure"
            });
        }

        // Simulate temporary failure
        if (
            payload.event === "test.flaky" &&
            attempt < 3
        ) {
            return respond(503, {
                message: "Temporarily unavailable"
            });
        }

        console.log("Webhook accepted successfully");

        return respond(200, {
            message: "Webhook received successfully"
        });
    }
    catch (error) {
        console.error(error);

        return respond(400, {
            message: "Invalid webhook payload"
        });
    }
});

server.listen(PORT, process.env.APP_HOST || "127.0.0.1", () => {
    console.log(
        `Test receiver running at http://127.0.0.1:${PORT}`
    );
});

process.once("SIGINT", () => {
    server.close();
});

process.once("SIGTERM", () => {
    server.close();
});
