const http = require("node:http");

const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
        res.statusCode = 200;
        res.end("Welcome to EventRelay");
    }
    else if (req.method === "GET" && req.url === "/health") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({
            status: "healthy"
        }));
    }
    else if (req.method === "POST" && req.url === "/webhook") {
        const MAX_BODY_SIZE = 1024 * 1024;
        let receivedBytes = 0;
        let tooLarge = false;
        req.setEncoding("utf8");
        let body = "";

        req.on("data", (chunk) => {
            if (tooLarge) {
                return;
            }

            receivedBytes += Buffer.byteLength(chunk, "utf8");

            if (receivedBytes > MAX_BODY_SIZE) {
                tooLarge = true;
                body = "";

                res.statusCode = 413;
                res.end("Payload too large");
                return;
            }

            body += chunk;
        });

        req.on("error", (error) => {
            console.error("Stream error:", error.message);

            body = "";

            if (!res.headersSent && !res.destroyed &&
                !req.socket.destroyed) {
                res.statusCode = 400;
                res.end("Request interrupted");
            }
        });

        req.on("end", () => {
            try {
                if (tooLarge) {
                    return;
                }
                const data = JSON.parse(body);

                if (
                    data === null ||
                    typeof data !== "object" ||
                    Array.isArray(data) ||
                    typeof data.event !== "string" ||
                    data.event.trim() === ""
                ) {
                    res.statusCode = 400;
                    res.end("Invalid payload");
                    return;
                }

                console.log("Complete body:", body);
                console.log("Event received:", data.event);

                res.statusCode = 200;
                res.end("Webhook received");

            } catch (error) {
                res.statusCode = 400;
                res.end("Invalid JSON");
            }
        });
    }
    else {
        res.statusCode = 404;
        res.end("Route not found");
    }
})

server.listen(3000, "127.0.0.1", () => {
    console.log("Server is running on port 3000");
});
