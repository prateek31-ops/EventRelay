
import "dotenv/config";
import {
    createHmac,
    createHash,
    timingSafeEqual
} from "node:crypto";

function requiredSecret(name: string): string {
    const value = process.env[name];

    if (!value || value.length < 32) {
        throw new Error(`${name} is missing or too short`);
    }

    return value;
}

const apiKey = requiredSecret("EVENTRELAY_API_KEY");
const webhookSecret = requiredSecret("WEBHOOK_SECRET");

function safeEqual(a: string, b: string): boolean {
    const hashA = createHash("sha256")
        .update(a)
        .digest();

    const hashB = createHash("sha256")
        .update(b)
        .digest();

    return timingSafeEqual(hashA, hashB);
}

// API authentication
export function isValidApiKey(value: unknown): boolean {
    return (
        typeof value === "string" &&
        safeEqual(value, apiKey)
    );
}

// Generate webhook signature
function signWebhook(
    timestamp: string,
    body: string | Buffer
): string {
    return createHmac("sha256", webhookSecret)
        .update(`${timestamp}.`)
        .update(body)
        .digest("hex");
}

// Verify webhook signature
export function verifyWebhook(
    timestamp: unknown,
    signature: unknown,
    body: Buffer
): boolean {

    if (
        typeof timestamp !== "string" ||
        typeof signature !== "string"
    ) {
        return false;
    }

    if (!/^\d{1,12}$/.test(timestamp)) {
        return false;
    }

    if (!/^sha256=[a-f0-9]{64}$/.test(signature)) {
        return false;
    }

    const currentTime = Math.floor(Date.now() / 1000);

    // Reject timestamps outside a five-minute window
    if (
        Math.abs(currentTime - Number(timestamp)) > 300
    ) {
        return false;
    }

    const expected =
        `sha256=${signWebhook(timestamp, body)}`;

    return safeEqual(signature, expected);
}

// Send a signed HTTP request
export async function signedWebhookFetch(
    url: string,
    options: RequestInit
): Promise<Response> {

    // Strict local-only outbound allowlist
    if (url !== "http://127.0.0.1:4000/webhook") {
        throw new Error("Destination is not allowed");
    }

    if (typeof options.body !== "string") {
        throw new Error("Webhook body must be a string");
    }

    const timestamp = String(
        Math.floor(Date.now() / 1000)
    );

    const signature = signWebhook(
        timestamp,
        options.body
    );

    const headers = new Headers(options.headers);

    headers.set(
        "X-EventRelay-Timestamp",
        timestamp
    );

    headers.set(
        "X-EventRelay-Signature",
        `sha256=${signature}`
    );

    const targetUrl =
        process.env.EVENTRELAY_DOCKER_DEMO === "true"
            ? "http://receiver:4000/webhook"
            : url;

    return fetch(targetUrl, {
        ...options,
        headers,
        redirect: "error"
    });
}
