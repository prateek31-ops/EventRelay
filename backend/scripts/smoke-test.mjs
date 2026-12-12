
import "dotenv/config";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const BASE_URL = "http://127.0.0.1:3000";
const ORIGIN = "http://127.0.0.1:8080";

const RECEIVER_URL =
    "http://127.0.0.1:4000/webhook";

const RUN_ID = randomUUID();

let passed = 0;


// ========================================
// Test reporting
// ========================================

function pass(name) {
    passed++;
    console.log(`PASS ${passed}: ${name}`);
}

function expectStatus(response, expected) {
    assert.equal(
        response.status,
        expected,
        response.data?.message ?? "Unexpected status"
    );
}


// ========================================
// HTTP request helper
// ========================================

async function request(path, options = {}) {

    const {
        method = "GET",
        body,
        cookie,
        apiKey,
        origin = ORIGIN
    } = options;

    const headers = {
        Origin: origin
    };

    if (cookie) {
        headers.Cookie = cookie;
    }

    if (apiKey) {
        headers["x-api-key"] = apiKey;
    }

    if (body !== undefined) {
        headers["Content-Type"] =
            "application/json";
    }

    const response = await fetch(
        `${BASE_URL}${path}`,
        {
            method,
            headers,

            body: body === undefined
                ? undefined
                : JSON.stringify(body),

            signal: AbortSignal.timeout(15000)
        }
    );

    const setCookie =
        response.headers.get("set-cookie");

    return {
        status: response.status,

        data: await response.json()
            .catch(() => null),

        setCookie,

        cookie: setCookie
            ? setCookie.split(";")[0]
            : null
    };
}


// ========================================
// Register test user
// ========================================

async function registerUser(name) {

    const email =
        `${name.toLowerCase()}_${RUN_ID}@example.com`;

    const password =
        `TestPassword_${randomUUID()}`;

    const response = await request(
        "/api/auth/register",
        {
            method: "POST",

            body: {
                name,
                email,
                password
            }
        }
    );

    expectStatus(response, 201);

    assert.ok(response.cookie);
    assert.ok(response.data.workspace.id);

    assert.match(
        response.setCookie,
        /HttpOnly/i
    );

    assert.match(
        response.setCookie,
        /SameSite=Strict/i
    );

    assert.equal(
        response.data.user.email,
        email
    );

    assert.equal(
        response.data.user.passwordHash,
        undefined
    );

    return {
        email,
        password,
        cookie: response.cookie,
        workspaceId: response.data.workspace.id
    };
}


// ========================================
// Create a destination
// ========================================

async function createDestination(cookie) {

    const response = await request(
        "/api/destinations",
        {
            method: "POST",
            cookie,

            body: {
                name: "Integration Test Receiver",
                url: RECEIVER_URL
            }
        }
    );

    expectStatus(response, 201);

    return response.data.destination;
}


// ========================================
// Submit an event
// ========================================

async function submitEvent(
    credentials,
    eventName,
    sourceId = `smoke_${randomUUID()}`
) {

    const payload = {
        id: sourceId,

        event: eventName,

        data: {
            orderId: "TEST_ORDER",
            amount: 2500
        }
    };

    const response = await request(
        "/api/events",
        {
            ...credentials,
            method: "POST",
            body: payload
        }
    );

    expectStatus(response, 201);

    assert.equal(
        response.data.deliveryCount,
        1
    );

    return {
        payload,
        event: response.data.event,
        deliveryId:
            response.data.event.deliveries[0].id
    };
}


// ========================================
// Wait for delivery completion
// ========================================

async function waitForDelivery(
    deliveryId,
    credentials
) {

    const deadline = Date.now() + 90000;

    while (Date.now() < deadline) {

        const response = await request(
            `/api/deliveries/${deliveryId}`,
            credentials
        );

        expectStatus(response, 200);

        const delivery = response.data;

        if (
            delivery.status === "SUCCEEDED" ||
            delivery.status === "DEAD_LETTER"
        ) {
            return delivery;
        }

        await sleep(3000);
    }

    throw new Error(
        `Delivery timed out: ${deliveryId}`
    );
}


// ========================================
// MAIN INTEGRATION TEST SUITE
// ========================================

async function run() {

    console.log(
        "\nEventRelay integration tests\n"
    );


    // ========================================
    // TEST 1: Health check
    // ========================================

    const health = await request("/health");

    expectStatus(health, 200);

    pass("Application health check");


    // ========================================
    // TEST 2: Unauthorized access
    // ========================================

    const unauthorized = await request(
        "/api/stats"
    );

    expectStatus(unauthorized, 401);

    const invalidKey = await request(
        "/api/stats",
        {
            apiKey: `er_live_${"0".repeat(64)}`
        }
    );

    expectStatus(invalidKey, 401);

    pass("Unauthorized requests rejected");


    // ========================================
    // TEST 3: User registration
    // ========================================

    const userA = await registerUser("Alice");
    const userB = await registerUser("Bob");

    assert.notEqual(
        userA.workspaceId,
        userB.workspaceId
    );

    pass("User registration and isolated workspaces");


    // ========================================
    // TEST 4: Duplicate registration
    // ========================================

    const duplicateUser = await request(
        "/api/auth/register",
        {
            method: "POST",

            body: {
                name: "Alice",
                email: userA.email,
                password: userA.password
            }
        }
    );

    expectStatus(duplicateUser, 409);

    pass("Duplicate registration rejected");


    // ========================================
    // TEST 5: Invalid login
    // ========================================

    const invalidLogin = await request(
        "/api/auth/login",
        {
            method: "POST",

            body: {
                email: userA.email,
                password: "IncorrectPassword123"
            }
        }
    );

    expectStatus(invalidLogin, 401);

    pass("Incorrect password rejected");


    // ========================================
    // TEST 6: Logout and login
    // ========================================

    const oldCookie = userA.cookie;

    const logout = await request(
        "/api/auth/logout",
        {
            method: "POST",
            cookie: oldCookie
        }
    );

    expectStatus(logout, 200);

    const expiredSession = await request(
        "/api/auth/me",
        {
            cookie: oldCookie
        }
    );

    expectStatus(expiredSession, 401);

    const login = await request(
        "/api/auth/login",
        {
            method: "POST",

            body: {
                email: userA.email,
                password: userA.password
            }
        }
    );

    expectStatus(login, 200);

    assert.ok(login.cookie);

    userA.cookie = login.cookie;

    pass("Login and session revocation");


    // ========================================
    // TEST 7: Session restoration
    // ========================================

    const me = await request(
        "/api/auth/me",
        {
            cookie: userA.cookie
        }
    );

    expectStatus(me, 200);

    assert.equal(
        me.data.workspace.id,
        userA.workspaceId
    );

    assert.equal(
        me.data.user.email,
        userA.email
    );

    pass("Session restoration");


    // ========================================
    // TEST 8: Destination isolation
    // ========================================

    const destinationA =
        await createDestination(userA.cookie);

    const destinationB =
        await createDestination(userB.cookie);

    assert.notEqual(
        destinationA.id,
        destinationB.id
    );

    const foreignDestination = await request(
        `/api/destinations/${destinationA.id}`,
        {
            cookie: userB.cookie
        }
    );

    expectStatus(foreignDestination, 404);

    const foreignUpdate = await request(
        `/api/destinations/${destinationA.id}`,
        {
            method: "PATCH",
            cookie: userB.cookie,
            body: {
                enabled: false
            }
        }
    );

    expectStatus(foreignUpdate, 404);

    const ownDestinations = await request(
        "/api/destinations",
        {
            cookie: userB.cookie
        }
    );

    expectStatus(ownDestinations, 200);

    assert.equal(
        ownDestinations.data.destinations.length,
        1
    );

    assert.equal(
        ownDestinations.data.destinations[0].id,
        destinationB.id
    );

    pass("Destination ownership enforced");


    // ========================================
    // TEST 9: Destination URL protection
    // ========================================

    const unsupportedDestination = await request(
        "/api/destinations",
        {
            method: "POST",
            cookie: userA.cookie,

            body: {
                name: "Unsupported endpoint",
                url: "https://example.com/webhook"
            }
        }
    );

    expectStatus(
        unsupportedDestination,
        400
    );

    pass("Unsupported destination rejected");


    // ========================================
    // TEST 10: Personal API key creation
    // ========================================

    const createdKey = await request(
        "/api/keys",
        {
            method: "POST",
            cookie: userA.cookie,

            body: {
                name: "Integration test key"
            }
        }
    );

    expectStatus(createdKey, 201);

    const personalKey =
        createdKey.data.apiKey;

    const keyId =
        createdKey.data.record.id;

    assert.match(
        personalKey,
        /^er_live_[a-f0-9]{64}$/
    );

    const keys = await request(
        "/api/keys",
        {
            cookie: userA.cookie
        }
    );

    expectStatus(keys, 200);

    assert.equal(
        keys.data.keys[0].keyHash,
        undefined
    );

    assert.equal(
        keys.data.keys[0].apiKey,
        undefined
    );

    pass("Personal API key generation");


    // ========================================
    // TEST 11: API key authentication
    // ========================================

    const keyAccess = await request(
        "/api/stats",
        {
            apiKey: personalKey
        }
    );

    expectStatus(keyAccess, 200);

    const keyManagement = await request(
        "/api/keys",
        {
            method: "POST",
            apiKey: personalKey,

            body: {
                name: "Forbidden key"
            }
        }
    );

    expectStatus(keyManagement, 403);

    const foreignKeyRevoke = await request(
        `/api/keys/${keyId}`,
        {
            method: "DELETE",
            cookie: userB.cookie
        }
    );

    expectStatus(foreignKeyRevoke, 404);

    pass("API key authentication and permissions");


    // ========================================
    // TEST 12: Event ingestion
    // ========================================

    const normal = await submitEvent(
        {
            apiKey: personalKey
        },
        "order.created"
    );

    assert.equal(
        normal.event.workspaceId,
        userA.workspaceId
    );

    pass("Authenticated event ingestion");


    // ========================================
    // TEST 13: Idempotency
    // ========================================

    const duplicateEvent = await request(
        "/api/events",
        {
            method: "POST",
            cookie: userA.cookie,
            body: normal.payload
        }
    );

    expectStatus(duplicateEvent, 200);

    assert.equal(
        duplicateEvent.data.event.id,
        normal.event.id
    );

    assert.equal(
        duplicateEvent.data.event.deliveries[0].id,
        normal.deliveryId
    );

    pass("Duplicate event prevention");


    // ========================================
    // TEST 14: Conflicting event content
    // ========================================

    const conflict = await request(
        "/api/events",
        {
            method: "POST",
            cookie: userA.cookie,

            body: {
                ...normal.payload,

                data: {
                    amount: 9999
                }
            }
        }
    );

    expectStatus(conflict, 409);

    pass("Conflicting event rejected");


    // ========================================
    // TEST 15: Event and delivery isolation
    // ========================================

    const userBEvents = await request(
        "/api/events",
        {
            cookie: userB.cookie
        }
    );

    expectStatus(userBEvents, 200);

    assert.equal(
        userBEvents.data.events.length,
        0
    );

    // Same source ID is allowed
    // in a different workspace

    const independentEvent = await submitEvent(
        {
            cookie: userB.cookie
        },
        "order.created",
        normal.payload.id
    );

    assert.notEqual(
        independentEvent.event.id,
        normal.event.id
    );

    const foreignDelivery = await request(
        `/api/deliveries/${normal.deliveryId}`,
        {
            cookie: userB.cookie
        }
    );

    expectStatus(foreignDelivery, 404);

    const foreignReplay = await request(
        `/api/deliveries/${normal.deliveryId}/replay`,
        {
            method: "POST",
            cookie: userB.cookie
        }
    );

    expectStatus(foreignReplay, 404);

    const userBDeliveries = await request(
        "/api/deliveries",
        {
            cookie: userB.cookie
        }
    );

    expectStatus(userBDeliveries, 200);

    assert.equal(
        userBDeliveries.data.deliveries.length,
        1
    );

    assert.equal(
        userBDeliveries.data.deliveries[0].id,
        independentEvent.deliveryId
    );

    const userBStats = await request(
        "/api/stats",
        {
            cookie: userB.cookie
        }
    );

    expectStatus(userBStats, 200);

    assert.equal(
        userBStats.data.totalEvents,
        1
    );

    assert.equal(
        userBStats.data.totalDeliveries,
        1
    );

    pass("Cross-workspace data access prevented");


    // ========================================
    // TEST 16: Successful webhook delivery
    // ========================================

    const success = await waitForDelivery(
        normal.deliveryId,
        {
            cookie: userA.cookie
        }
    );

    assert.equal(
        success.status,
        "SUCCEEDED"
    );

    assert.equal(success.attemptCount, 1);
    assert.equal(success.attempts.length, 1);
    assert.equal(success.attempts[0].statusCode, 200);

    pass("Successful signed webhook delivery");


    // ========================================
    // TEST 17: Automatic retries
    // ========================================

    const flaky = await submitEvent(
        {
            cookie: userA.cookie
        },
        "test.flaky"
    );

    const recovered = await waitForDelivery(
        flaky.deliveryId,
        {
            cookie: userA.cookie
        }
    );

    assert.equal(
        recovered.status,
        "SUCCEEDED"
    );

    assert.equal(
        recovered.attemptCount,
        3
    );

    assert.equal(
        recovered.attempts.length,
        3
    );

    assert.deepEqual(
        recovered.attempts.map(
            attempt => attempt.statusCode
        ),
        [503, 503, 200]
    );

    pass("Automatic retries and recovery");


    // ========================================
    // TEST 18: Dead-letter handling
    // ========================================

    const failure = await submitEvent(
        {
            cookie: userA.cookie
        },
        "test.fail"
    );

    const failed = await waitForDelivery(
        failure.deliveryId,
        {
            cookie: userA.cookie
        }
    );

    assert.equal(
        failed.status,
        "DEAD_LETTER"
    );

    assert.equal(failed.attemptCount, 5);
    assert.equal(failed.attempts.length, 5);

    pass("Dead-letter handling");


    // ========================================
    // TEST 19: Manual replay
    // ========================================

    const replay = await request(
        `/api/deliveries/${failure.deliveryId}/replay`,
        {
            method: "POST",
            cookie: userA.cookie
        }
    );

    expectStatus(replay, 202);

    const replayed = await waitForDelivery(
        failure.deliveryId,
        {
            cookie: userA.cookie
        }
    );

    assert.equal(
        replayed.status,
        "DEAD_LETTER"
    );

    assert.equal(replayed.replayCount, 1);
    assert.equal(replayed.attemptCount, 10);
    assert.equal(replayed.attempts.length, 10);

    pass("Manual replay preserves attempt history");


    // ========================================
    // TEST 20: Webhook signature enforcement
    // ========================================

    const unsigned = await fetch(
        RECEIVER_URL,
        {
            method: "POST",

            headers: {
                "Content-Type":
                    "application/json"
            },

            body: JSON.stringify({
                event: "order.created",
                data: {}
            }),

            signal: AbortSignal.timeout(10000)
        }
    );

    assert.equal(
        unsigned.status,
        401
    );

    pass("Unsigned webhook rejected");


    // ========================================
    // TEST 21: API key revocation
    // ========================================

    const revoked = await request(
        `/api/keys/${keyId}`,
        {
            method: "DELETE",
            cookie: userA.cookie
        }
    );

    expectStatus(revoked, 200);

    const revokedAccess = await request(
        "/api/stats",
        {
            apiKey: personalKey
        }
    );

    expectStatus(revokedAccess, 401);

    pass("Revoked API key rejected");


    // ========================================
    // TEST 22: Cross-origin protection
    // ========================================

    const crossOrigin = await request(
        "/api/events",
        {
            method: "POST",
            cookie: userA.cookie,

            origin: "https://example.com",

            body: {
                id: randomUUID(),
                event: "order.created",
                data: {}
            }
        }
    );

    expectStatus(crossOrigin, 403);

    pass("Cross-origin mutation rejected");


    // ========================================
    // TEST 23: Payload limit
    // ========================================

    const oversized = await request(
        "/api/events",
        {
            method: "POST",
            cookie: userA.cookie,

            body: {
                id: randomUUID(),
                event: "order.created",

                data: {
                    content: "x".repeat(17000)
                }
            }
        }
    );

    expectStatus(oversized, 413);

    pass("Oversized payload rejected");


    // ========================================
    // TEST 24: One-click demo workspace
    // ========================================

    const demo = await request(
        "/api/auth/demo",
        {
            method: "POST"
        }
    );

    expectStatus(demo, 201);

    assert.ok(demo.cookie);

    assert.equal(
        demo.data.workspace.isDemo,
        true
    );

    assert.ok(
        new Date(
            demo.data.workspace.expiresAt
        ).getTime() > Date.now()
    );

    const demoDestinations = await request(
        "/api/destinations",
        {
            cookie: demo.cookie
        }
    );

    expectStatus(demoDestinations, 200);

    assert.equal(
        demoDestinations.data.destinations.length,
        1
    );

    const demoStats = await request(
        "/api/stats",
        {
            cookie: demo.cookie
        }
    );

    expectStatus(demoStats, 200);

    assert.equal(
        demoStats.data.totalEvents,
        0
    );

    pass("Isolated one-click demo workspace");


    // ========================================
    // TEST 25: Demo permissions
    // ========================================

    const demoKey = await request(
        "/api/keys",
        {
            method: "POST",
            cookie: demo.cookie,

            body: {
                name: "Forbidden demo key"
            }
        }
    );

    expectStatus(demoKey, 403);

    const demoForeignDelivery = await request(
        `/api/deliveries/${normal.deliveryId}`,
        {
            cookie: demo.cookie
        }
    );

    expectStatus(demoForeignDelivery, 404);

    pass("Demo workspace permissions enforced");


    // ========================================
    // TEST 26: Concurrent event quota
    // ========================================

    // Disable the demo receiver so quota
    // testing does not flood the delivery queue.

    const demoDestination =
        demoDestinations.data.destinations[0];

    const disabled = await request(
        `/api/destinations/${demoDestination.id}`,
        {
            method: "PATCH",
            cookie: demo.cookie,

            body: {
                enabled: false
            }
        }
    );

    expectStatus(disabled, 200);

    const quotaPayload = {
        id: `quota_${randomUUID()}`,
        event: "order.created",
        data: {
            test: true
        }
    };

    const first = await request(
        "/api/events",
        {
            method: "POST",
            cookie: demo.cookie,
            body: quotaPayload
        }
    );

    expectStatus(first, 201);

    // Create a total of 29 events

    for (let i = 1; i < 29; i++) {

        const response = await request(
            "/api/events",
            {
                method: "POST",
                cookie: demo.cookie,

                body: {
                    id: `quota_${randomUUID()}`,
                    event: "order.created",
                    data: {
                        test: true
                    }
                }
            }
        );

        expectStatus(response, 201);
    }

    // Two simultaneous requests compete
    // for the last remaining event slot.

    const concurrent = await Promise.all(

        [1, 2].map(() => request(
            "/api/events",
            {
                method: "POST",
                cookie: demo.cookie,

                body: {
                    id: `quota_${randomUUID()}`,
                    event: "order.created",
                    data: {
                        test: true
                    }
                }
            }
        ))

    );

    assert.deepEqual(
        concurrent
            .map(response => response.status)
            .sort((a, b) => a - b),

        [201, 429]
    );

    assert.ok(
        concurrent.some(response =>
            response.status === 429 &&
            response.data.message.includes(
                "Workspace event limit reached"
            )
        )
    );

    const quotaStats = await request(
        "/api/stats",
        {
            cookie: demo.cookie
        }
    );

    expectStatus(quotaStats, 200);

    assert.equal(
        quotaStats.data.totalEvents,
        30
    );

    // Duplicate submissions must still
    // work after the quota is reached.

    const quotaDuplicate = await request(
        "/api/events",
        {
            method: "POST",
            cookie: demo.cookie,
            body: quotaPayload
        }
    );

    expectStatus(quotaDuplicate, 200);

    pass("Concurrent workspace quota enforcement");


    // ========================================
    // End test sessions
    // ========================================

    for (
        const cookie of [
            userA.cookie,
            userB.cookie,
            demo.cookie
        ]
    ) {
        const result = await request(
            "/api/auth/logout",
            {
                method: "POST",
                cookie
            }
        );

        expectStatus(result, 200);
    }


    // ========================================
    // FINAL RESULT
    // ========================================

    console.log(
        `\nAll ${passed} integration tests passed!\n`
    );
}

run().catch(error => {

    console.error(
        "\nINTEGRATION TEST FAILED:"
    );

    console.error(error);

    process.exitCode = 1;
});
