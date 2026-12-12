# EventRelay

**A self-hosted webhook delivery engine and monitoring console, built to demonstrate reliable asynchronous event processing.**

[![EventRelay CI](https://github.com/prateek31-ops/EventRelay/actions/workflows/ci.yml/badge.svg)](https://github.com/prateek31-ops/EventRelay/actions/workflows/ci.yml)

EventRelay accepts application events, persists delivery work in PostgreSQL, and dispatches signed webhooks through Redis-backed background workers. It handles temporary failures with automatic retries, records delivery attempts, and supports manual replay of failed deliveries from a React dashboard.

> **Scope:** This is a single-tenant engineering demonstration. Outbound delivery is deliberately restricted to a bundled test receiver. It is not a general-purpose hosted webhook service or an exactly-once delivery system.

## Why EventRelay?

An order service may need to notify another application even when that application's endpoint is temporarily unavailable. Calling the endpoint synchronously couples the two systems and makes failures difficult to handle. EventRelay separates event ingestion from delivery, stores delivery intent durably, and makes retry history visible to an operator.

## Architecture

```mermaid
flowchart LR
    P[Event producer] -->|POST /api/events| A[Fastify API]
    U[React dashboard] <-->|REST API via Nginx| A
    A -->|Atomic write| DB[(PostgreSQL)]
    DB --> O[Outbox publisher]
    O -->|Stable job ID| Q[(Redis / BullMQ)]
    Q --> W[Delivery worker]
    W -->|Signed HTTP POST| R[Test receiver]
    R -->|HTTP response| W
    W -->|Attempt and status| DB
    C[Recovery service] <-->|Inspect and reconcile| DB
    C <-->|Check job state| Q
```

### How delivery works

1. The API validates an incoming event and authenticates the request using an API key.
2. A database transaction stores the event, a delivery for each enabled destination, and the corresponding outbox records.
3. The publisher polls the outbox, creates BullMQ jobs with stable delivery identifiers, and records publication.
4. A worker sends a timestamped, HMAC-signed HTTP request and records the result in PostgreSQL.
5. Temporary or permanent HTTP failures are retried with exponential backoff until the attempt budget is exhausted. Exhausted deliveries enter the `DEAD_LETTER` state.
6. An operator can replay a dead-letter delivery, starting another attempt cycle while preserving prior history.
7. A reconciliation process checks stale nonterminal deliveries against queue state and either reopens missing jobs with remaining attempts or marks inconsistent records as dead letters.

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING
    PROCESSING --> SUCCEEDED: HTTP 2xx
    PROCESSING --> RETRYING: Failure with attempts remaining
    RETRYING --> PROCESSING: Scheduled retry
    PROCESSING --> DEAD_LETTER: Attempts exhausted
    PENDING --> DEAD_LETTER: Unrecoverable destination error
    RETRYING --> DEAD_LETTER: Unrecoverable destination error
    DEAD_LETTER --> PENDING: Manual replay
    SUCCEEDED --> [*]
```

The diagram illustrates the normal delivery lifecycle; reconciliation can also move stale nonterminal records back to pending or to dead letter.

## Implemented capabilities

- JSON event ingestion and schema validation; unique source event IDs and conflict detection.
- Transactional outbox for persistent delivery intent and stable queue job IDs.
- Asynchronous processing using BullMQ and Redis; worker concurrency of five.
- Five attempts per default delivery cycle, with a two-second exponential backoff base and ten-second outbound request timeout.
- Persistent HTTP status, duration, errors, attempt history and replay count.
- Dead-letter status, manual replay and background reconciliation of missing or inconsistent queue jobs.
- Shared API-key authentication, request rate limiting and timestamped HMAC-SHA256 webhook signatures.
- React dashboard for event submission, destination management, delivery inspection, filtering and replay.
- Docker Compose packaging, database migrations and automated integration tests in GitHub Actions.

## Technology stack

| Layer | Technology |
| --- | --- |
| API and workers | Node.js, TypeScript, Fastify |
| Durable state | PostgreSQL, Prisma |
| Job queue | Redis, BullMQ |
| Dashboard | React, Vite |
| Reverse proxy | Nginx |
| Infrastructure | Docker Compose |
| CI | GitHub Actions |

## Quick start (local Docker demo)

Prerequisites: Git, Node.js 22, Docker with Compose v2. Ensure ports 3000, 4000, 5432, 6379 and 8080 are available locally.

```bash
git clone https://github.com/prateek31-ops/EventRelay.git
cd EventRelay
node scripts/setup-env.mjs
docker compose -f docker-compose.yml -f compose.app.yml up -d --build
```

The setup script creates `.env` and `backend/.env` with random credentials on a fresh installation. It does not overwrite an existing configuration. Never commit or share these files.

Check the services:

```bash
docker compose -f docker-compose.yml -f compose.app.yml ps -a
curl http://127.0.0.1:3000/health
```

The one-time `migrate` service should exit successfully; the other services should remain running. The API health endpoint checks PostgreSQL connectivity, not the health of every worker.

1. Open the dashboard at **http://127.0.0.1:8080**.
2. Connect using `EVENTRELAY_API_KEY` from your local `backend/.env`. The dashboard keeps this key in memory until reload or disconnect.
3. Open **Destinations**. If not already registered, register `Test receiver` at `http://127.0.0.1:4000/webhook`. Keep it enabled. A fresh installation has no destinations, so this step is required to see delivery activity.
4. Open **Events**, select `order.created`, click **New ID**, and submit the default JSON payload.
5. Open **Deliveries**, refresh if needed, and inspect the matching delivery and its attempt history.

| Local endpoint | Purpose |
| --- | --- |
| `http://127.0.0.1:8080` | Dashboard (Nginx) |
| `http://127.0.0.1:3000/health` | API and database health |
| `http://127.0.0.1:4000/health` | Test receiver health |
| `http://127.0.0.1:4000/webhook` | Registered demo destination |

All published ports are loopback-bound. In Docker demo mode, the worker resolves the allowed destination to the receiver service over the internal Compose network.

## Live demonstration

Use a new source event ID for each new scenario. Keep the same ID and payload only when demonstrating idempotency.

| Event / action | Expected result |
| --- | --- |
| `order.created` | `SUCCEEDED`, one attempt |
| Submit the identical event again | Existing event returned; no duplicate delivery |
| Same ID with changed payload | HTTP 409 conflict |
| `test.flaky` | HTTP 503 twice, then HTTP 200; three attempts |
| `test.fail` | Five HTTP 500 attempts; `DEAD_LETTER` |
| Replay a `test.fail` delivery | Five additional failed attempts, ten total; history retained |

The failure simulation is deterministic and implemented in the bundled receiver. Replay does not turn a permanently failing endpoint into a successful one.

See [DEMO.md](docs/DEMO.md) for the presentation sequence and an optional outbox interruption exercise.

## REST API

All `/api/` endpoints require the `x-api-key` header. JSON write requests require `Content-Type: application/json` where applicable.

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/health` | Database-backed API health |
| POST | `/api/events` | Ingest an event |
| GET | `/api/events` | Recent events |
| POST | `/api/destinations` | Register a destination |
| GET | `/api/destinations` | List destinations |
| GET | `/api/destinations/:id` | Destination detail |
| PATCH | `/api/destinations/:id` | Enable or disable a destination |
| GET | `/api/deliveries` | Recent deliveries; optional `status` filter |
| GET | `/api/deliveries/:id` | Delivery and attempt history |
| POST | `/api/deliveries/:id/replay` | Replay a dead-letter delivery |
| GET | `/api/stats` | Dashboard aggregates |

Example event body for `POST /api/events`:

```json
{
  "id": "order-101-created",
  "event": "order.created",
  "data": { "orderId": "ORD-101", "amount": 2500 }
}
```

A new event returns HTTP 201. An identical event ID and content returns HTTP 200 with the existing record; reusing the ID with different content returns HTTP 409. Ingestion success means durable acceptance, not completed delivery.

## Integration tests

With Docker services running and exactly one enabled destination (the test receiver), run from the repository root:

```bash
cd backend
npm ci
npm run test:integration
cd ..
```

The ten tests cover health, authentication, ingestion, idempotency, conflicts, successful delivery, automatic retries, dead-letter handling, replay and unsigned webhook rejection. Tests create new records; run them against a disposable or demonstration database, never a production database.

GitHub Actions builds the stack on a clean Linux runner, applies migrations, registers the test endpoint and runs the suite. See the [workflow runs](https://github.com/prateek31-ops/EventRelay/actions) for actual results. The integration suite does not establish crash recovery under every failure mode, browser compatibility or throughput limits.

## Repository structure

```text
EventRelay/
├── .github/workflows/ci.yml
├── backend/
│   ├── prisma/                 # Schema and migrations
│   ├── scripts/smoke-test.mjs  # Integration tests
│   └── src/
│       ├── routes/             # Events, destinations, deliveries, stats
│       ├── server.ts           # Fastify API
│       ├── db.ts               # Prisma database client
│       ├── queue.ts            # BullMQ connection
│       ├── outbox.ts           # Outbox publisher
│       ├── worker.ts           # Delivery processing
│       ├── recovery.ts         # Queue reconciliation
│       ├── security.ts         # Authentication and signing
│       └── test-receiver.ts    # Deterministic receiver
├── frontend/                  # React console and Nginx
├── scripts/setup-env.mjs      # Local credentials initialization
├── docs/                      # Documentation
├── labs/                      # Learning experiments
├── docker-compose.yml         # PostgreSQL and Redis
└── compose.app.yml            # Application services
```

## Design decisions and limitations

- PostgreSQL is the durable record of accepted events and delivery intent; Redis coordinates asynchronous work. The outbox reduces the risk of losing work between a database commit and queue publication.
- Delivery is designed around at-least-once attempts. If a receiver processes a request but the worker crashes before recording success, duplicate HTTP delivery is possible. Downstream consumers should implement their own idempotency.
- Destination registration accepts HTTP(S) URLs, but actual delivery is deliberately restricted to the local demo receiver; arbitrary external destinations cannot be delivered to.
- Authentication uses a single shared API key and signing secret; tenant isolation, per-destination signing keys and production secret management are not implemented.
- The current publisher and reconciliation strategy is intended for a single instance of each service. Queue jobs and delivery history are retained; retention policies and load testing remain future work.
- Recovery logic is implemented, but dedicated worker crash, Redis failure and database interruption tests are still needed. The ten-test suite is not a comprehensive resilience certification.
- The dashboard is a local operator console; public deployment requires TLS, appropriate access controls, infrastructure monitoring, backups and stronger rate-limit strategy. Do not expose the receiver or database publicly.

## Stop the stack

```bash
docker compose -f docker-compose.yml -f compose.app.yml down
```

Named database and Redis volumes are preserved. Do not add `-v` unless you intentionally want to delete stored demo data and queue state.
