# Krikbuzz Live Architecture

## Overview

Krikbuzz Live is a TypeScript npm monorepo: `shared/` defines cricket types and pure scoring, `server/` provides Express REST, WebSocket, PostgreSQL, Redis, and optional LLM integrations, and `web/` provides the React/Vite client. PostgreSQL is the source of truth. The server applies cricket state, commits balls, and publishes after commit. No LLM call is in the ball commit path.

```mermaid
flowchart LR
  C[React client] -->|REST| S[Express server]
  C <-->|/ws| S
  S -->|SQL transactions| P[(Postgres)]
  S -->|optional pub/sub and rate limits| R[(Redis)]
  S -->|async commentary, Ask, summaries| L[OpenAI-compatible providers]
  SIM[Simulator or replay] -->|writeBall| P
  P -->|committed ball| S
  S -->|ball/event| C
```

Key implementations: [server/src/app.ts](/D:/Krikbuzz/server/src/app.ts), [server/src/index.ts](/D:/Krikbuzz/server/src/index.ts), [shared/src/scoring.ts](/D:/Krikbuzz/shared/src/scoring.ts), [server/src/writer.ts](/D:/Krikbuzz/server/src/writer.ts).

## Folder layout

- `shared/src/types.ts`, `scoring.ts`: state, deliveries, scoring, innings transitions.
- `server/src/index.ts`, `app.ts`: startup, Express routes, static production web serving.
- `server/src/writer.ts`, `simulator.ts`, `script.ts`, `replay.ts`: committed match generation.
- `server/src/db.ts`, `schema.sql`, `state.ts`, `balls.ts`: PostgreSQL and state reconstruction.
- `server/src/ws.ts`, `bus.ts`: realtime transport and Redis/in-memory fan-out.
- `server/src/predictions.ts`, `auth.ts`, `chat*.ts`, `routes/`: game and account features.
- `server/src/{llm,commentary,inningsSummary,numberCheck}.ts`, `routes/ask.ts`: AI and answer guards.
- `web/src/useMatchSocket.ts`, `App.tsx`, `FanPanels.tsx`: snapshots, reconnect, live UI.
- `docker-compose.yml`, `Dockerfile`: local PostgreSQL/Redis and production image.

## Data model

PostgreSQL tables: `users`, `matches`, `balls`, `commentary_cache`, `innings_summaries`, `predictions`, and `chat` ([server/schema.sql](/D:/Krikbuzz/server/schema.sql)).

- `matches` stores metadata, `source`, `last_seq`, and JSON match state.
- `balls` is keyed by `(match_id, seq)` and stores innings/over/ball, JSON delivery and score, and commentary source/text.
- `predictions` is unique per `(match_id, user_id, innings, over_no)`.
- `chat` references a user and match; `users` stores bcrypt password hashes and `fan`/`admin` role.
- `innings_summaries` is keyed by `(match_id, innings)`; comment cache is keyed by a ball-fact hash.

## Ball path

The simulator or replay calls `writeBall` in a PostgreSQL transaction ([server/src/writer.ts](/D:/Krikbuzz/server/src/writer.ts)). The transaction locks the match row, derives the next state, computes `seq = last_seq + 1`, inserts the ball, updates match state/sequence, scores an ended over, and commits. After commit, it publishes the ball and queues commentary/inning-summary work. `apply` validates deliveries and advances scores in [shared/src/scoring.ts](/D:/Krikbuzz/shared/src/scoring.ts).

The demo simulator generates seeded deliveries from [server/src/script.ts](/D:/Krikbuzz/server/src/script.ts). Replay loading validates Cricsheet JSON and supplies an exact delivery sequence for `replay-1` ([server/src/replay.ts](/D:/Krikbuzz/server/src/replay.ts)).

## Simulator leadership and recovery

At startup, each process attempts a PostgreSQL advisory lock for `demo` and `replay-1` ([server/src/index.ts](/D:/Krikbuzz/server/src/index.ts), [server/src/lock.ts](/D:/Krikbuzz/server/src/lock.ts)). Only the lock holder runs that simulator. If a process loses the process/lock, a later restart can acquire it; a non-leader does not retry acquisition. Match state and `last_seq` are persisted, so an acquired leader resumes from the stored state. A replay stops at end of its source and is not manually writable.

## WS resume

`/ws` requires `matchId` and optional `since` ([server/src/ws.ts](/D:/Krikbuzz/server/src/ws.ts)). During catch-up it reads persisted balls after `since` in database pages, buffers live bus events, sends those events, and then sends `{type:"synced",lastSeq}`. It de-duplicates and fills sequence gaps from the database. The React client loads a snapshot, keeps the latest sequence, reconnects with `since`, ignores duplicates, and uses bounded reconnect delays ([web/src/useMatchSocket.ts](/D:/Krikbuzz/web/src/useMatchSocket.ts)).

With Redis configured, a Redis pub/sub bus fans one event to subscribers on every instance. With no Redis URL, bus state is process-local ([server/src/bus.ts](/D:/Krikbuzz/server/src/bus.ts)).

## Predictions, auth, and roles

Prediction submission locks the match row and compares the requested `(innings, over)` to the server-computed open target ([server/src/routes/predictions.ts](/D:/Krikbuzz/server/src/routes/predictions.ts)). The database unique constraint rejects duplicate submissions. At over end or match end, the transaction sums over runs and sets exact predictions to 10 points, adjacent buckets to 3, and all others to 0 ([server/src/predictions.ts](/D:/Krikbuzz/server/src/predictions.ts)).

Signup/login use zod, bcrypt hashes, and signed JWT bearer tokens valid for seven days ([server/src/auth.ts](/D:/Krikbuzz/server/src/auth.ts)). Startup recreates the configured admin user. Server middleware distinguishes `fan` and `admin`; the manual simulate endpoint additionally requires `admin` ([server/src/routes/matches.ts](/D:/Krikbuzz/server/src/routes/matches.ts)).

## Chat moderation

Chat is zod-validated, authenticated, rate-limited, and match-checked. The code allows 5 messages per 10-second window per user ([server/src/routes/chat.ts](/D:/Krikbuzz/server/src/routes/chat.ts), [server/src/chatRateLimit.ts](/D:/Krikbuzz/server/src/chatRateLimit.ts)). Redis provides a shared limiter; otherwise the limiter is process-local. A blocklist is checked first, then an LLM JSON moderation call has a 2-second timeout; if the LLM fails, the blocklist result remains false and the message can proceed ([server/src/chatModeration.ts](/D:/Krikbuzz/server/src/chatModeration.ts)).

## AI

- Commentary is queued outside ball transactions and flushes cached/generated lines only for matches with a live client/subscriber. It batches up to six, validates numbers against the ball, caches results, and keeps template text on failure ([server/src/commentary.ts](/D:/Krikbuzz/server/src/commentary.ts)).
- Ask maps a question to a fixed intent; the answer is then recomputed from stored ball rows with no generative number calculation. It falls back to keyword mapping or a fixed unsupported answer ([server/src/routes/ask.ts](/D:/Krikbuzz/server/src/routes/ask.ts)).
- At innings completion, template highlights are stored and published, then an optional LLM rephrasing is accepted only if it matches the template's allowed numbers ([server/src/inningsSummary.ts](/D:/Krikbuzz/server/src/inningsSummary.ts)).
- LLM providers are OpenAI-compatible `/chat/completions` endpoints. The client has minute/day token buckets, configurable RPM/RPD, an 80% commentary sub-budget, 429 retry handling, per-request deadlines, and primary-to-fallback provider iteration ([server/src/llm.ts](/D:/Krikbuzz/server/src/llm.ts)).

## Scaling, deployment, and operations

The multi-stage image runs Node 22 and serves `web/dist` from Express at the same origin ([Dockerfile](/D:/Krikbuzz/Dockerfile)). Docker Compose defines PostgreSQL 16 and Redis 7; it does not define an application replica or reverse proxy ([docker-compose.yml](/D:/Krikbuzz/docker-compose.yml)).

Multiple app processes share PostgreSQL and Redis. PostgreSQL advisory locks elect one simulator per match. Redis is required for cross-process bus fan-out and chat limiting; HTTP API limiters remain process-local. Ball pruning runs hourly and removes old balls for finished, non-demo matches after the configured retention days ([server/src/pruning.ts](/D:/Krikbuzz/server/src/pruning.ts)).

## Key decisions and trade-offs

- SQL transactions and row/advisory locks prevent duplicate or concurrent ball leaders, at the cost of serializing match writes.
- Postgres JSON state is operational state; catch-up and replay depend on persisted balls.
- Redis pub/sub improves cross-process delivery but no Redis history exists; sequence catch-up comes from Postgres.
- Templates are committed before asynchronous AI rewrites, preserving usable content if providers fail.
- Ask uses fixed intent code over unrestricted LLM answers, trading breadth for deterministic match-data arithmetic.

## Known limitations

- Redis is optional; without it, live fan-out and chat limiting do not cross app processes.
- The WebSocket protocol has no authentication or authorization; `/ws` validates only `matchId` and `since`.
- REST API limiters are process-local; only chat can use shared Redis limiting.
- Startup-acquired advisory leadership is not polled for reacquisition by an initially inactive process.
- Replay is read-only through the app API and stopped after source deliveries.
- Pruning excludes `demo` only; finished replay or other non-demo matches are eligible for old-ball deletion.
