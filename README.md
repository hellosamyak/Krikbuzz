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
Requires Node.js 22+, npm and Docker. Docker Compose provides the local Postgres database; Redis is optional.

```bash
git clone https://github.com/hellosamyak/Krikbuzz krikbuzz
cd krikbuzz
npm ci
```

Copy [`.env.example`](./.env.example) to `.env` (`Copy-Item .env.example .env` in PowerShell, or `cp .env.example .env` in a POSIX shell). Set `DATABASE_URL` to the local Compose database (`postgresql://krikbuzz:krikbuzz@localhost:5433/krikbuzz`), and replace the `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `JWT_SECRET` placeholders with values of your choice. The example contains no usable credentials. Leave the optional LLM and Redis settings empty to run without those integrations.

```bash
docker compose up -d db
npm run dev
```

The server initializes the schema and seeds the admin account on startup. Keep `npm run dev` running, then in another terminal run the tests and checks (they also use the configured Postgres database):

```bash
npm test
npm run typecheck
npm run build
```

The test suite initializes its own test data in the configured database. To check a running server, use `npm run smoke -- http://localhost:3000` (or set `BASE_URL`). Optional `ADMIN_EMAIL` and `ADMIN_PASSWORD` let the smoke test verify an admin simulation; without them it checks that a fan is forbidden from simulating.

Production image:

```bash
docker build -t krikbuzz .
docker run --rm -p 3000:3000 --env-file .env krikbuzz
```

### Environment variables
`npm` scripts load `.env.example` and then `.env`. Required values must be set in `.env`; numeric entries below are example defaults, not credentials.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Required Postgres connection string |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Required seeded admin account |
| `JWT_SECRET` | Required token-signing secret |
| `PORT` | Server port (3000) |
| `SIM_INTERVAL_MS` | Delay between balls (2500 ms; capped at 3000) |
| `BALL_RETENTION_DAYS` | Retention for completed-match balls before pruning (5 days) |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Optional primary OpenAI-compatible provider |
| `LLM_FALLBACK_BASE_URL`, `LLM_FALLBACK_API_KEY`, `LLM_FALLBACK_MODEL` | Optional fallback provider |
| `LLM_RPM`, `LLM_RPD` | LLM request limits per minute and day (60 and 1000) |
| `REDIS_URL` | Optional Redis URL for shared fan-out and chat limits |
| `BASE_URL` | Optional URL for smoke/load scripts |
| `MATCH_ID` | Match used by load/fan-out scripts (`demo`) |
| `SOCKETS`, `DURATION_MS` | Load-script client count and run duration (500 and 10000 ms) |
| `FANOUT_URL_A`, `FANOUT_URL_B` | Optional existing instance URLs for the fan-out script |
| `FANOUT_PORT_A`, `FANOUT_PORT_B` | Local fan-out instance ports (3101 and 3102) |

### Live demo and test accounts
- Live app: [https://krikbuzz-08wm.onrender.com](https://krikbuzz-08wm.onrender.com)
- Fan test login: `userone@example.com` / `userone@123`
- Admin password: shared privately.

### Feature status
M1–M7 map to the Engine, Simulator, Realtime, Auth, Predictions, Chat and AI phases in [`PROMPTS.md`](./PROMPTS.md); G1/G2 map to Live UI and Fan UI.

| Item | Status | Evidence |
|---|---|---|
| M1 — Engine | Done | Scoring implementation and tests: [`shared/src/scoring.ts`](./shared/src/scoring.ts), [`shared/src/scoring.test.ts`](./shared/src/scoring.test.ts). |
| M2 — Simulator | Done | Ball simulation and tests: [`server/src/simulator.ts`](./server/src/simulator.ts), [`server/src/simulator.test.ts`](./server/src/simulator.test.ts). |
| M3 — Realtime | Done | WebSocket implementation/tests: [`server/src/ws.ts`](./server/src/ws.ts), [`server/src/ws.test.ts`](./server/src/ws.test.ts); smoke check: [`scripts/smoke.mjs`](./scripts/smoke.mjs). |
| M4 — Auth | Done | Auth implementation and integration tests: [`server/src/auth.ts`](./server/src/auth.ts), [`server/src/auth.test.ts`](./server/src/auth.test.ts). |
| M5 — Predictions | Done | Prediction implementation and tests: [`server/src/predictions.ts`](./server/src/predictions.ts), [`server/src/predictions.test.ts`](./server/src/predictions.test.ts). |
| M6 — Chat | Done | Chat and moderation tests: [`server/src/chat.test.ts`](./server/src/chat.test.ts), [`server/src/chatModeration.test.ts`](./server/src/chatModeration.test.ts). |
| M7 — AI | Done | AI tests: [`server/src/ai.test.ts`](./server/src/ai.test.ts), [`server/src/inningsSummary.test.ts`](./server/src/inningsSummary.test.ts); [`STATUS.md`](./STATUS.md) records test, typecheck and build checks. |
| G1 — Live UI | Partial | UI and component tests exist ([`web/src/App.tsx`](./web/src/App.tsx), [`web/src/App.test.tsx`](./web/src/App.test.tsx)); no manual browser verification was supplied. |
| G2 — Fan UI | Partial | Fan panels and UI tests exist ([`web/src/FanPanels.tsx`](./web/src/FanPanels.tsx), [`web/src/App.test.tsx`](./web/src/App.test.tsx)); no manual browser verification was supplied. |
| Bonus — Redis | Partial | Redis integration and fan-out script exist ([`server/src/bus.ts`](./server/src/bus.ts), [`scripts/fanout.mjs`](./scripts/fanout.mjs)); successful two-instance execution is not recorded in [`STATUS.md`](./STATUS.md). |
| Bonus — Innings summaries | Done | Implementation and tests: [`server/src/inningsSummary.ts`](./server/src/inningsSummary.ts), [`server/src/inningsSummary.test.ts`](./server/src/inningsSummary.test.ts). |
| Bonus — Voice Ask | Partial | Voice input implementation/tests: [`web/src/voiceInput.ts`](./web/src/voiceInput.ts), [`web/src/voiceInput.test.tsx`](./web/src/voiceInput.test.tsx); live browser/device verification is not recorded. |
| Bonus — Cricsheet replay | Done | `replay-1` is marked done in [`STATUS.md`](./STATUS.md); implementation/tests: [`server/src/replay.ts`](./server/src/replay.ts), [`server/src/replay.test.ts`](./server/src/replay.test.ts). |
| Bonus — PWA | Not done | Listed as a possible extra in [`PROMPTS.md`](./PROMPTS.md); no implementation is recorded in the current status/history. |
| Bonus — Wicket push notifications | Not done | Listed as a possible extra in [`PROMPTS.md`](./PROMPTS.md); no implementation is recorded in the current status/history. |

“Done” here means the feature has implementation and test evidence; UI/browser and multi-instance runtime checks are not marked done without recorded verification.

### AI usage log
- **Claude:** planning, specs, prompts, UI mockup and deployment help (project-owner report).
- **Implementation tools:** Copilot (model name not provided in the available sources); OpenCode using Big Pickle and DeepSeek V4.1 Flash 1214 Free (project-owner report).
- **LLM in the app:** generates ball commentary, moderates chat, rephrases computed innings highlights, and classifies Ask questions; match answers are computed from stored data.
- **What the project owner verified personally:** not specified in the available git history, [`STATUS.md`](./STATUS.md) or supplied facts. `STATUS.md` records 67 passing tests, typecheck and build, but does not identify who ran them.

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
