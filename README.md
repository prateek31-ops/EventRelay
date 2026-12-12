# EventRelay

[![EventRelay CI](https://github.com/prateek31-ops/EventRelay/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/prateek31-ops/EventRelay/actions/workflows/ci.yml)

**A fault-tolerant webhook delivery platform with asynchronous processing, isolated workspaces, automatic retries and a delivery monitoring console.**

EventRelay separates event acceptance from outbound HTTP delivery. Applications submit JSON events; background workers deliver them to a controlled webhook receiver. Delivery attempts, failures and replay history are persisted and visible in a React dashboard.

[Quick start](#quick-start) · [Architecture](#architecture) · [API reference](#api-reference) · [Demo walkthrough](docs/DEMO.md) · [Design notes](docs/ARCHITECTURE.md)

> This is a production-oriented engineering portfolio project, not a general-purpose hosted webhook service. Outbound destinations are deliberately restricted to a controlled test receiver.

## Highlights

- Transactional outbox: events, delivery records and outbox entries are written together in PostgreSQL.
- Asynchronous delivery with Redis and BullMQ; automatic exponential-backoff retries, dead-letter handling and manual replay.
- Workspace-scoped idempotency and data access, including concurrent event quota enforcement.
- HMAC-signed webhook requests, password hashing, revocable API keys and HTTP-only login cookies.
- Delivery console with attempt history, status filters, statistics and one-click failure scenarios.
- Temporary demo workspaces, resource limits and automatic database cleanup.
- Reproducible Docker Compose setup and a 26-case integration suite executed by GitHub Actions.

## Architecture

```mermaid
flowchart LR
    Client[Browser or API client] --> API[Fastify API]
    API --> DB[(PostgreSQL)]
    DB --> Publisher[Outbox publisher]
    Publisher --> Queue[(Redis / BullMQ)]
    Queue --> Worker[Delivery worker]
    Worker --> Receiver[Controlled webhook receiver]
    Worker --> DB
    Recovery[Recovery service] --> DB
    Recovery --> Queue
    Cleanup[Cleanup service] --> DB
    Browser[React console / Nginx] --> API
```

1. The API authenticates the caller and validates the incoming event.
2. One database transaction stores the event and creates delivery and outbox records for enabled destinations in the workspace.
3. The publisher enqueues delivery jobs. Workers process them independently from the request that created the event.
4. Workers sign outbound requests and persist each attempt. Retryable delivery failures are retried with exponential backoff; exhausted deliveries enter `DEAD_LETTER`.
5. Operators inspect the attempt history or schedule a new delivery cycle. Recovery reconciles stale outbox and queue state; cleanup removes eligible expired demo data.

Delivery is designed around **at-least-once processing**, not exactly-once HTTP side effects. A receiver should deduplicate repeated deliveries using a stable event or delivery identifier.

See [architecture and design decisions](docs/ARCHITECTURE.md) for the data model, state machine and trade-offs.

## Technology stack

| Layer | Technology |
| --- | --- |
| API and background services | Node.js 22, TypeScript, Fastify |
| Persistence | PostgreSQL, Prisma ORM |
| Queue | Redis, BullMQ |
| Frontend | React, Vite, Nginx |
| Infrastructure | Docker, Docker Compose |
| Testing and CI | Node.js integration tests, GitHub Actions |

## Quick start

### Prerequisites

- Git
- Node.js 22
- Docker Engine or Docker Desktop with Docker Compose v2
- Available local ports for the app and its database/queue services

### Run locally

```bash
git clone https://github.com/prateek31-ops/EventRelay.git
cd EventRelay
node scripts/setup-env.mjs
docker compose -f docker-compose.yml -f compose.app.yml up -d --build
```

The setup script creates local `.env` and `backend/.env` files with generated credentials. It does not overwrite existing credentials. If only one file exists, resolve the incomplete configuration before continuing. Never commit real environment files.

Open **http://127.0.0.1:8080**. The migration container should exit successfully; the long-running services should remain up.

| Local address | Purpose |
| --- | --- |
| http://127.0.0.1:8080 | Dashboard |
| http://127.0.0.1:3000/health | API health |
| http://127.0.0.1:4000/health | Test receiver health |

Inspect or stop the services:

```bash
docker compose -f docker-compose.yml -f compose.app.yml ps -a
docker compose -f docker-compose.yml -f compose.app.yml logs --tail=50 api worker outbox recovery cleanup
docker compose -f docker-compose.yml -f compose.app.yml stop
```

Avoid `down -v` on a database you want to keep; it removes Compose-managed data volumes.

### Try the dashboard

Choose **Try Demo** to get a temporary workspace with a preconfigured receiver. On the Overview page, run one of the built-in scenarios and inspect the resulting delivery and attempt history.

| Scenario | Event type | Expected result in normal operation |
| --- | --- | --- |
| Success | `order.created` | HTTP 200, one attempt |
| Automatic retry | `test.flaky` | Two HTTP 503 responses, then HTTP 200 |
| Permanent failure | `test.fail` | Five failed attempts, then `DEAD_LETTER` |
| Replay | Replay a dead-letter delivery | New retry cycle, previous attempts retained |

The permanent-failure receiver intentionally keeps failing after replay. These scenarios exercise actual backend requests and queue processing, not simulated UI animations.

For persistent access, sign up, register the test receiver `http://127.0.0.1:4000/webhook` in Destinations, then create a personal API key in the API Keys page if needed.

## API reference

Use a browser session for account management. A registered workspace can also authenticate programmatic event and delivery requests using the `x-api-key` header. A newly created key is displayed once; store it securely.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Public health check |
| POST | `/api/auth/register` | Create an account and workspace |
| POST | `/api/auth/login` | Start a login session |
| GET | `/api/auth/me` | Retrieve the current session |
| POST | `/api/auth/logout` | Revoke current session |
| POST | `/api/auth/demo` | Create a temporary demo workspace |
| POST | `/api/events` | Ingest an event |
| GET | `/api/events` | List workspace events |
| POST | `/api/destinations` | Register the supported receiver |
| GET | `/api/destinations` | List destinations |
| GET | `/api/destinations/:id` | Read destination details |
| PATCH | `/api/destinations/:id` | Enable or disable a destination |
| GET | `/api/deliveries` | List deliveries; optional `status` filter |
| GET | `/api/deliveries/:id` | Inspect delivery and attempts |
| POST | `/api/deliveries/:id/replay` | Replay a dead-letter delivery |
| GET | `/api/stats` | Workspace statistics |
| POST | `/api/keys` | Create personal API key (session only) |
| GET | `/api/keys` | List API key metadata (session only) |
| DELETE | `/api/keys/:id` | Revoke an API key (session only) |

### Example: ingest an order event

First register an enabled destination in the dashboard. Create an API key and enter it at the hidden shell prompt (Bash / Git Bash):

```bash
read -rsp 'EventRelay API key: ' EVENTRELAY_KEY; echo
curl -i http://127.0.0.1:3000/api/events \
  -H "x-api-key: $EVENTRELAY_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"id":"order-101-created","event":"order.created","data":{"orderId":"101","amount":2500,"currency":"INR"}}'
unset EVENTRELAY_KEY
```

| Response | Meaning |
| --- | --- |
| `201 Created` | New event persisted; delivery scheduled through the outbox if a destination is enabled |
| `200 OK` | Same event ID and content already stored in the workspace |
| `409 Conflict` | Same ID with different content |
| `401 Unauthorized` | Missing or invalid credentials |
| `413 Payload Too Large` | Event data exceeds the payload limit |
| `429 Too Many Requests` | Rate limit or workspace quota reached |

A successful ingestion response is not a guarantee of successful delivery. Inspect the delivery record for its final outcome.

## Resource policies

| Resource | Demo | Registered |
| --- | ---: | ---: |
| Stored events per workspace | 30 | 500 |
| Serialized event data | 16 KiB | 16 KiB |
| Supported destination | One controlled receiver | One controlled receiver |
| Manual replays per delivery | 2 | 5 |
| Active personal API keys | 0 | 5 |
| Session lifetime | 1 hour | 7 days |

Expired demo workspaces are eligible for cleanup after a grace period of one hour, subject to delivery status and ownership checks. Registered workspaces are not automatically deleted. Revoked key records and retained Redis job history are not bounded by the active-key quota or PostgreSQL cleanup.

## Testing

With the complete Docker stack running:

```bash
cd backend
npm ci
npm run test:integration
```

The suite creates its own accounts, destinations and events. It checks authentication, revocation, workspace isolation, event ingestion, duplicate and conflicting IDs, normal delivery, retry recovery, dead-letter handling, replay history, signature enforcement, payload limits and concurrent event quotas. Local test accounts remain in the database; use a disposable environment for repeated test runs.

The [CI workflow](.github/workflows/ci.yml) builds the application, starts a temporary Docker stack and runs the integration suite. See [Actions](https://github.com/prateek31-ops/EventRelay/actions) for actual results.

## Repository layout

```text
EventRelay/
├── backend/              # API, database schema, workers and integration tests
├── frontend/             # React delivery console and Nginx configuration
├── docs/                 # Architecture and demo walkthrough
├── labs/                 # Learning experiments
├── scripts/              # Local environment setup
├── .github/workflows/    # CI
├── docker-compose.yml    # PostgreSQL and Redis
└── compose.app.yml       # Application and background services
```

## Security and deployment scope

The application uses password hashing, hashed session tokens and API keys, workspace authorization, restricted outbound URLs, signature verification, request validation and rate/resource limits. The controlled destination is an intentional safety boundary, not support for arbitrary third-party URLs.

Before exposing a shared instance publicly, configure HTTPS, `COOKIE_SECURE=true`, the exact `APP_ORIGIN`, appropriate trusted-proxy/IP rate-limit settings, infrastructure-level abuse controls, secrets management, monitoring and backups. Keep database and Redis ports private. The environment generator still provisions a legacy API-key variable for compatibility; it is not a personal login credential.

Known limitations: no email verification or password reset, one user per workspace, shared receiver signing secret, no arbitrary external destination delivery, and incomplete coverage of cleanup, replay/key quotas and crash reconciliation. Database cleanup does not bound retained queue jobs. Global account creation/storage abuse and multi-replica behaviour need further hardening. No throughput or uptime benchmark is claimed.

## Author

Built by [Prateek](https://github.com/prateek31-ops) as a software engineering portfolio project focused on reliable asynchronous systems.
