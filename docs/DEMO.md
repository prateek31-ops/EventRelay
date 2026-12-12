# EventRelay demo walkthrough

[Back to README](../README.md) · [Architecture](ARCHITECTURE.md)

The goal is to demonstrate real delivery reliability in a few simple interactions. No external webhook account or API key is necessary in demo mode.

## Start the application

From the repository root:

```bash
node scripts/setup-env.mjs
docker compose -f docker-compose.yml -f compose.app.yml up -d --build
docker compose -f docker-compose.yml -f compose.app.yml ps -a
```

Open http://127.0.0.1:8080. Use a fresh demo workspace or sign out of an existing account first.

## Walkthrough

| Step | Action | What to inspect |
| --- | --- | --- |
| 1 | Click **Try Demo** | Isolated temporary workspace and a preconfigured enabled receiver |
| 2 | Run **Successful delivery** | `SUCCEEDED`, one HTTP 200 attempt |
| 3 | Run **Automatic retry** | Two failed attempts (503), then a successful attempt (200) |
| 4 | Run **Dead-letter and replay** | Five failed attempts and eventual `DEAD_LETTER` |
| 5 | Inspect the dead-letter delivery and click Replay | New cycle; previous attempts remain in history; permanent failure is expected again |
| 6 | Return to Overview | Counts, delivery distribution and completion-based success rate |

Auto-refresh polls the API; the delivery state may change between polls. If it is disabled, click Refresh. Failed delivery scenarios take multiple attempts because the backend uses real exponential backoff.

## Show the authenticated workflow (optional)

1. Sign out and register a new account. Use a password of 12–128 characters.
2. Open Destinations and register `http://127.0.0.1:4000/webhook`.
3. Run a success scenario and inspect the delivery.
4. Open API Keys and create a key. Use the event-ingestion example in the [README](../README.md#example-ingest-an-order-event).
5. Revoke the key and verify that subsequent API-key requests are rejected.
6. Sign out and log in again. The registered workspace retains its records.

Do not show real credentials, raw API keys, session cookies or private environment files in screenshots or recordings.

## What to explain in an interview

- **Why asynchronous?** The ingestion request is not blocked by the receiver's latency or failures.
- **Why an outbox?** It closes the gap between database persistence and queue publication by making work discoverable from a durable database record.
- **Why retry?** Temporary receiver failures are normal. Backoff reduces repeated pressure while giving the receiver time to recover.
- **Why dead-letter?** Persistent failures need an explicit terminal state instead of unlimited retries.
- **Why replay?** Operators can start another cycle without deleting the historical attempts.
- **Why idempotency?** A client retry should not generate another event and another delivery for the same workspace-scoped event ID and content.
- **Why workspace isolation?** Each authenticated account must access only its own events, endpoints and delivery history.

Do not claim exactly-once delivery, unrestricted third-party webhook routing or production load capacity. The current receiver is intentionally controlled, and retries can produce duplicate side effects at an external receiver unless it deduplicates requests.

## Troubleshooting

```bash
docker compose -f docker-compose.yml -f compose.app.yml ps -a
docker compose -f docker-compose.yml -f compose.app.yml logs --tail=50 api worker receiver outbox recovery cleanup
```

- No delivery: verify that the destination is enabled and inspect the outbox and worker logs.
- Authentication errors: use the dashboard at the expected local origin; check cookie settings and session expiry.
- Demo expired or quota reached: create a fresh demo workspace after signing out, subject to rate limits.
- Database migration failed: inspect migration logs. Do not delete existing database volumes to troubleshoot.
