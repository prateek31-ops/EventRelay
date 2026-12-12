# Architecture and design decisions

[Back to README](../README.md) · [Demo walkthrough](DEMO.md)

## System boundaries

EventRelay is an asynchronous webhook delivery system. PostgreSQL is the durable record of events, delivery state and attempts. Redis/BullMQ schedules background work. The HTTP API handles ingestion and authenticated queries; it does not synchronously deliver events to receivers.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Fastify API
    participant P as PostgreSQL
    participant O as Outbox publisher
    participant Q as BullMQ / Redis
    participant W as Worker
    participant R as Test receiver
    C->>A: POST /api/events
    A->>P: Transaction: event + deliveries + outbox
    P-->>A: Commit
    A-->>C: 201 Created
    O->>P: Read unpublished outbox records
    O->>Q: Enqueue delivery job
    O->>P: Record publication
    Q->>W: Execute delivery job
    W->>R: Signed HTTP POST
    R-->>W: HTTP response
    W->>P: Persist attempt and update delivery state
```

The publisher can run as soon as the ingestion transaction commits. The diagram shows a logical sequence, not a guarantee that publication happens after the client receives the HTTP response.

## Data model

```mermaid
erDiagram
    WORKSPACE ||--o| USER : owns
    WORKSPACE ||--o{ SESSION : authorizes
    WORKSPACE ||--o{ API_KEY : authorizes
    WORKSPACE ||--o{ EVENT : contains
    WORKSPACE ||--o{ DESTINATION : contains
    EVENT ||--o{ DELIVERY : generates
    DESTINATION ||--o{ DELIVERY : receives
    DELIVERY ||--o{ DELIVERY_ATTEMPT : records
    DELIVERY ||--o| OUTBOX : schedules
```

- A registered workspace has one user; a demo workspace has no registered user and expires.
- Events have a workspace-scoped unique source ID. Destination URLs are unique within a workspace.
- A delivery connects one event to one destination. An attempt records the outcome and timing of an individual HTTP request.
- A delivery has at most one current outbox record. A replay replaces that record and starts a new cycle without deleting prior attempts.
- Session and API-key secrets are represented by hashes in persistent storage.

## Delivery lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING: Worker claims delivery
    PROCESSING --> SUCCEEDED: Successful response
    PROCESSING --> RETRYING: Failure with retry budget left
    RETRYING --> PROCESSING: Next attempt
    PROCESSING --> DEAD_LETTER: Retry budget exhausted
    DEAD_LETTER --> PENDING: Authorized manual replay
```

The normal delivery cycle permits up to five attempts. Exponential backoff starts at approximately two seconds between failed attempts and subsequent retries (actual timing depends on queue and worker availability). Replay increments the replay counter and records a new cycle boundary; the cumulative attempt history remains intact. Recovery can reconcile inconsistent queue/database state outside the normal transitions above.

## Reliability decisions

| Problem | Design | Trade-off |
| --- | --- | --- |
| Database succeeds but queue publication fails | Transactional outbox and background publisher | Extra storage and eventual publication latency |
| Receiver is unavailable | Bounded retries with exponential backoff | Delayed completion; receiver may see duplicate requests |
| Repeated failures | Dead-letter state and manual replay | Operator action may be required |
| Client repeats an event | Workspace-scoped unique source ID and content comparison | Caller must choose stable IDs |
| Publication/recovery races | Deterministic job identity per delivery/replay cycle and database state checks | Not a distributed exactly-once guarantee |
| Concurrent event submissions | PostgreSQL workspace row lock and quota check in a transaction | Serializes ingestion within one workspace |

### Failure model

The system is designed for at-least-once processing. Consider a receiver that accepts an HTTP request immediately before the worker loses connectivity or crashes while recording the result. The platform may send that event again. Transactional outbox and job deduplication reduce internal loss and duplicate scheduling, but do not guarantee exactly-once side effects at the receiver.

The recovery process checks stale publication and queue state to reconcile incomplete delivery work. Crash windows and multi-replica execution need additional fault-injection tests before making stronger reliability claims.

## Authentication and isolation

Browser sessions use an HTTP-only, SameSite=Strict cookie. Passwords are hashed with scrypt, and high-entropy session tokens and personal API keys are hashed before storage. Secure cookies require HTTPS and the corresponding environment setting.

The API derives workspace identity from validated credentials rather than a user-supplied workspace ID. Event, destination, delivery and statistics queries are scoped to that workspace. Delivery access checks both event and destination ownership. API key management requires a browser login session, and demo users cannot create personal keys.

Webhook requests are signed using HMAC with a shared test-receiver secret. Outbound URLs are restricted to the controlled receiver to avoid exposing an arbitrary network-request proxy. Production per-destination signing secrets, network egress policy and secure external destination onboarding are not implemented.

## Resource lifecycle

Events and active keys have workspace quotas. PostgreSQL locks serialize quota-sensitive creation within a workspace. Replay scheduling checks terminal state, current replay count and the replay limit before updating the delivery and its outbox in a transaction.

The cleanup process runs periodically, deletes expired sessions, and considers expired demo workspaces after a grace period. It preserves unfinished deliveries and skips inconsistent ownership. Related database records are removed in a transaction in dependency order. It does not clean retained BullMQ jobs, and registered accounts and revoked keys need a separate long-term retention policy.

## Deployment boundary

The current Compose architecture is a local reproducible environment with one instance of each background service. Public deployment requires HTTPS, exact allowed origin configuration, secure cookies, trusted reverse proxy configuration, infrastructure rate/abuse controls, private database and queue networking, persistent storage and monitoring. Treat the project as a production-oriented prototype rather than a fully hardened SaaS.

## Verification boundary

The 26-case integration suite covers authentication, tenant isolation, event idempotency, delivery outcomes, signing, replay history, payload size and a concurrent event quota check. It does not fully exercise cleanup, replay/key quota exhaustion, service interruption, high load or multi-instance coordination. CI results are the evidence of executed automated tests; no performance benchmarks are asserted.
