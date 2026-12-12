
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const BASE_URL = "http://127.0.0.1:3000";
const API_KEY = process.env.EVENTRELAY_API_KEY;

assert.ok(API_KEY, "Missing API key");

async function request(
    path,
    method = "GET",
    body,
    authenticated = true
) {
    const headers = {};

    if (authenticated) {
        headers["x-api-key"] = API_KEY;
    }

    if (body !== undefined) {
        headers["Content-Type"] = "application/json";
    }

    const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers,
        body: body === undefined
            ? undefined
            : JSON.stringify(body),
        signal: AbortSignal.timeout(10000)
    });

    return {
        status: response.status,
        data: await response.json()
    };
}

async function waitForDelivery(id) {
    const deadline = Date.now() + 90000;

    while (Date.now() < deadline) {
        const response = await request(
            `/api/deliveries/${id}`
        );

        assert.equal(response.status, 200);

        const delivery = response.data;

        if (
            delivery.status === "SUCCEEDED" ||
            delivery.status === "DEAD_LETTER"
        ) {
            return delivery;
        }

        await sleep(3000);
    }

    throw new Error(`Delivery timed out: ${id}`);
}

async function submitEvent(eventName) {
    const payload = {
        id: `smoke_${randomUUID()}`,
        event: eventName,
        data: {
            orderId: "TEST_ORDER",
            amount: 2500
        }
    };

    const response = await request(
        "/api/events",
        "POST",
        payload
    );

    assert.equal(response.status, 201);
    assert.equal(response.data.deliveryCount, 1);

    return {
        payload,
        event: response.data.event,
        deliveryId: response.data.event.deliveries[0].id
    };
}

async function run() {
    console.log("\nEventRelay integration tests\n");

    // Test 1: Health check
    const health = await request(
        "/health", "GET", undefined, false
    );

    assert.equal(health.status, 200);
    console.log("PASS: Health check");

    // Test 2: API authentication
    const unauthorized = await request(
        "/api/stats", "GET", undefined, false
    );

    assert.equal(unauthorized.status, 401);

    const authorized = await request("/api/stats");

    assert.equal(authorized.status, 200);
    console.log("PASS: API authentication");

    // Confirm the test environment
    const destinations = await request("/api/destinations");

    assert.equal(destinations.status, 200);

    const enabled = destinations.data.destinations.filter(
        destination => destination.enabled
    );

    assert.equal(
        enabled.length,
        1,
        "Enable exactly one test destination"
    );

    assert.equal(
        enabled[0].url,
        "http://127.0.0.1:4000/webhook"
    );

    // Test 3: Event ingestion
    const normal = await submitEvent("order.created");
    console.log("PASS: Event ingestion");

    // Test 4: Idempotency
    const duplicate = await request(
        "/api/events",
        "POST",
        normal.payload
    );

    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.event.id, normal.event.id);
    assert.equal(duplicate.data.deliveryCount, 1);
    assert.equal(
        duplicate.data.event.deliveries[0].id,
        normal.deliveryId
    );

    console.log("PASS: Idempotency");

    // Test 5: Conflicting event
    const conflict = await request(
        "/api/events",
        "POST",
        {
            ...normal.payload,
            data: { amount: 9999 }
        }
    );

    assert.equal(conflict.status, 409);
    console.log("PASS: Conflict detection");

    // Test 6: Successful webhook
    const success = await waitForDelivery(normal.deliveryId);

    assert.equal(success.status, "SUCCEEDED");
    assert.equal(success.attemptCount, 1);
    assert.equal(success.attempts.length, 1);

    console.log("PASS: Webhook delivery");

    // Test 7: Automatic retries
    const flaky = await submitEvent("test.flaky");

    const recovered = await waitForDelivery(
        flaky.deliveryId
    );

    assert.equal(recovered.status, "SUCCEEDED");
    assert.equal(recovered.attemptCount, 3);
    assert.equal(recovered.attempts.length, 3);

    console.log("PASS: Automatic retries");

    // Test 8: Dead-letter handling
    const failure = await submitEvent("test.fail");

    const failed = await waitForDelivery(
        failure.deliveryId
    );

    assert.equal(failed.status, "DEAD_LETTER");
    assert.equal(failed.attemptCount, 5);
    assert.equal(failed.attempts.length, 5);

    console.log("PASS: Dead-letter handling");

    // Test 9: Manual replay
    const replay = await request(
        `/api/deliveries/${failure.deliveryId}/replay`,
        "POST"
    );

    assert.equal(replay.status, 202);

    const replayed = await waitForDelivery(
        failure.deliveryId
    );

    assert.equal(replayed.status, "DEAD_LETTER");
    assert.equal(replayed.replayCount, 1);
    assert.equal(replayed.attemptCount, 10);
    assert.equal(replayed.attempts.length, 10);

    console.log("PASS: Manual replay");

    // Test 10: Reject unsigned webhook
    const unsigned = await fetch(
        "http://127.0.0.1:4000/webhook",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                event: "order.created",
                data: {}
            }),
            signal: AbortSignal.timeout(10000)
        }
    );

    assert.equal(unsigned.status, 401);
    console.log("PASS: Webhook signature enforcement");

    console.log("\nAll 10 integration tests passed!\n");
}

run().catch(error => {
    console.error("\nTEST FAILED:", error);
    process.exitCode = 1;
});
