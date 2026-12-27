# Krikbuzz Live

A mobile-first, real-time cricket match centre: live scores, ball-by-ball commentary, over predictions, a leaderboard, moderated fan chat and "Ask the match".

> **Status: in development.** The demo match runs continuously when the server is connected to Postgres.

## Features
- **Live feed:** every delivery is sequenced and pushed over WebSockets.
- **Resumable connections:** a client reconnects with its last `seq` and receives missed balls in order.
- **Predictions:** pick the next over's run bucket (`0-5`, `6-10`, `11+`); 10 points for exact, 3 for adjacent.
- **Fan chat:** 5 messages per 10 seconds, with blocklist and LLM moderation.
- **AI commentary:** one line per ball, with a template fallback so the feed never waits.
- **Innings summaries:** three code-computed highlights at innings end, rephrased by the LLM with a template fallback.
- **Ask the match:** answers come from stored match data; unsupported questions are refused.
- **Demo match:** an always-running simulated T20 with id `demo`.
- **Cricsheet replay:** match `replay-1` replays the Sydney Thunder vs Sydney Sixers T20 from [Cricsheet](https://cricsheet.org/), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Architecture
```mermaid
flowchart LR
  Sim[Ball simulator] -->|transaction| DB[(Postgres)]
  Sim -->|after commit| Bus[Event bus]
  Bus --> Hub[WebSocket hub]
  Hub --> Web[React client]
  Web -->|REST| API[Express API]
  API --> DB
  API --> LLM[LLM provider]
  Queue[Commentary queue] --> LLM
  Queue --> DB
  Queue --> Bus
```

### Design decisions
| Problem | Approach |
|---|---|
| Missed or duplicate balls | Buffer live events while replaying from the database, then de-duplicate by `seq` |
| Late predictions | Ball writes and predictions lock the same match row |
| Invented statistics | The LLM only classifies the question; code computes the answer |
| Slow or rate-limited LLM | Commentary is queued, batched and cached, outside the live path |

## Tech stack
TypeScript, React, Vite, Node.js, Express, `ws`, PostgreSQL, Vitest. LLM access goes through any OpenAI-compatible API. Redis is optional; when `REDIS_URL` is set, realtime fan-out and the chat rate limit are shared across instances.

## Getting started
Requires Node.js, npm and Docker.

```bash
git clone https://github.com/hellosamyak/Krikbuzz krikbuzz
cd krikbuzz
npm install
cp .env.example .env    # fill in the values
docker compose up -d    # Postgres (and Redis)
npm run dev
```

The production image builds the web client and serves it from the API server:

```bash
docker build -t krikbuzz .
docker run --rm -p 3000:3000 --env-file .env krikbuzz
```

Postgres must be reachable at `DATABASE_URL`; the server applies the schema and seeds the admin account at startup. Set `BASE_URL` or pass a URL after `--` to `npm run smoke` to check a running server. Optional `ADMIN_EMAIL` and `ADMIN_PASSWORD` let the smoke test verify a successful admin simulation; otherwise it verifies that a fan is forbidden from simulating.

### Environment variables
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `JWT_SECRET` | Token signing secret |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Seeded admin account |
| `SIM_INTERVAL_MS` | Delay between balls (default 2500, max 3000) |
| `BALL_RETENTION_DAYS` | Keep balls from completed games for this many days before hourly pruning (default 5) |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Primary LLM provider |
| `LLM_FALLBACK_*` | Optional second provider |
| `LLM_RPM`, `LLM_RPD` | Request limits for your LLM plan |
| `REDIS_URL` | Optional; enables multi-instance fan-out |

### Scripts
| Command | Action |
|---|---|
| `npm run dev` | Start server and web app |
| `npm test` | Run tests |
| `npm run typecheck` | Type-check all workspaces |
| `npm run build` | Production build |
| `npm run smoke -- http://localhost:3000` | Check required API routes and WebSocket resume against a running server |
| `npm run fanout` | Start two Redis-backed instances and prove ball/chat fan-out, a single simulator, shared chat limit, and no duplicates |

## API
Protected routes use `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Health check |
| POST | `/api/auth/signup` | Create a fan account and get a token |
| POST | `/api/auth/login` | Get a token |
| GET | `/api/matches` | List matches |
| GET | `/api/matches/:id` | Match state and recent balls |
| GET | `/api/matches/:id/balls?since=<seq>` | Balls after `seq` |
| POST | `/api/matches/:id/predictions` | `{innings, over, bucket}` |
| GET | `/api/matches/:id/leaderboard` | Rankings |
| GET | `/api/matches/:id/chat` | Recent chat |
| POST | `/api/matches/:id/chat` | `{text}` (Bearer token) |
| POST | `/api/matches/:id/ask` | `{question}` (Bearer token) |
| POST | `/api/matches/:id/simulate` | `{balls?}` (admin token only) |
| WS | `/ws?matchId=<id>&since=<seq>` | Live events |

HTTP API requests are rate-limited. Responses include security headers; request logs record method, path, status, and duration without logging query strings or request bodies.

## Project structure
```
shared/   types and cricket scoring logic
server/   API, WebSocket hub, simulator, AI
web/      React client
docs/     specifications
```
