# EventRelay — live demonstration guide

## Before presenting

- Start Docker Desktop and launch from the repository root:
  `docker compose -f docker-compose.yml -f compose.app.yml up -d`
- Run `docker compose -f docker-compose.yml -f compose.app.yml ps -a`. Migration should have exited with code 0; the other services should be running.
- Open `http://127.0.0.1:8080`, connect privately with the local API key, and confirm exactly one enabled destination: `http://127.0.0.1:4000/webhook`.
- Keep the repository architecture diagram, GitHub Actions page and dashboard ready in separate tabs. Do not show `.env` files or credentials on a shared screen.
- Use only synthetic data. No internet is required for the running local application once images and dependencies are available.

## Opening (30 seconds)

“EventRelay is an asynchronous webhook delivery platform. When an application produces an event, we persist it and deliver it using background workers. If the receiving service fails, EventRelay retries automatically, keeps a history of the attempts and lets an operator replay exhausted deliveries. This version uses a controlled receiver so I can demonstrate failure scenarios reliably.”

## Live sequence (about 3–5 minutes, after startup)

1. **Normal delivery:** Events → New ID → `order.created` → Submit event. Deliveries → Inspect matching source ID. Show `SUCCEEDED`, HTTP 200 and one attempt.
2. **Idempotency:** Return to Events without changing the source ID, event name or JSON. Submit again. Show the existing-event message. Return to the delivery history and verify there is no duplicate delivery. Optionally change the amount with the same ID and submit to demonstrate a conflict, then restore the payload.
3. **Temporary failure:** Events → New ID → `test.flaky` → Submit. Inspect the new delivery. The receiver returns HTTP 503 on the first two attempts, then HTTP 200 on the third. Show the recorded errors, durations and final status. Auto-refresh is every six seconds; use Refresh if needed.
4. **Permanent failure:** Events → New ID → `test.fail` → Submit. Inspect the delivery. Five failed HTTP 500 attempts are expected, with nominal retry intervals of 2, 4, 8 and 16 seconds plus processing overhead. Use the intervening time to explain the architecture diagram. Show `DEAD_LETTER` after exhaustion.
5. **Replay:** In the dead-letter delivery's details, select Replay delivery. Show the additional attempt cycle and the retained history. The receiver still fails deliberately, so the expected terminal state remains `DEAD_LETTER`, with ten cumulative attempts and one replay. Do not claim that replay itself fixes the endpoint.
6. **Proof of validation:** Show GitHub Actions and the successful integration-test job. Explain that the tests use a fresh Dockerized environment, rather than only checking mocked functions.

## Optional reliability exercise — interrupt the outbox publisher

This demonstrates persistence of new delivery intent across an outbox-service interruption, not every possible worker or database crash. Rehearse privately before presenting; avoid it during a timed interview unless it has passed on your machine.

From the repository root:

```bash
docker compose -f docker-compose.yml -f compose.app.yml stop outbox
```

In the dashboard, create a **new** `order.created` event. It should be accepted by the API and its delivery should remain pending while the publisher is stopped. If it does not, check whether you stopped the correct service and whether the destination is enabled.

```bash
docker compose -f docker-compose.yml -f compose.app.yml start outbox
```

Refresh the delivery. It should become `SUCCEEDED`, showing that persisted work can be published after the service resumes. Always restart the outbox service after the exercise.

## Key interview explanations

| Question | Answer |
| --- | --- |
| Why not call the destination directly? | It couples ingestion latency and availability to the receiver. Background delivery separates acceptance from execution. |
| Why PostgreSQL and Redis? | PostgreSQL stores durable event and delivery records; Redis/BullMQ coordinates queued work and retry schedules. |
| Why an outbox? | Event and delivery intent are written in one database transaction. A publisher later forwards that intent to the queue. |
| Is delivery exactly once? | No. Stable IDs reduce duplicate work, but a crash after an HTTP side effect can still cause repeated delivery. Receiver-side idempotency is needed. |
| Why exponential backoff? | Increasing delays reduce repeated load on an unavailable receiver. |
| What is replay? | A new attempt cycle for a dead-letter delivery, with the prior attempt records preserved. |
| Can it deliver to any URL? | Not in this version. The worker is restricted to the bundled receiver to avoid uncontrolled outbound requests. |
| Is it production-ready? | It is a tested single-tenant local demo. General outbound routing, public authentication, TLS, retention, load tests and broader failure testing remain future work. |

## Final rehearsal checklist

- [ ] Dashboard opens and connects without exposing credentials.
- [ ] Exactly one test receiver is enabled.
- [ ] Normal event succeeds with one attempt.
- [ ] Identical resubmission does not create another delivery.
- [ ] Conflicting reuse of the source ID is rejected.
- [ ] Flaky event succeeds after three attempts.
- [ ] Permanent failure enters dead letter after five attempts.
- [ ] Replay retains previous attempts and adds a new cycle.
- [ ] Outbox interruption exercise passes (optional but recommended).
- [ ] Architecture diagram renders on GitHub.
- [ ] CI is green for the latest commit.
- [ ] Three actual screenshots captured: overview, flaky attempt history, dead-letter or replay details.

For backup, keep screenshots and a short screen recording of a successful rehearsal. If a live component fails, disclose it and show the recorded demonstration rather than claiming the live run succeeded.
