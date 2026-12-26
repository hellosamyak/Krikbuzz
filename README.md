# Krikbuzz Live

A mobile-first, real-time cricket match centre: live scores, ball-by-ball commentary, over predictions, a leaderboard, moderated fan chat and "Ask the match".

> **Status: in development.** The features below describe the target design.

## Features
- **Live feed:** every delivery is sequenced and pushed over WebSockets.
- **Resumable connections:** a client reconnects with its last `seq` and receives missed balls in order.
- **Predictions:** pick the next over's run bucket (`0-5`, `6-10`, `11+`); 10 points for exact, 3 for adjacent.
- **Fan chat:** 5 messages per 10 seconds, with blocklist and LLM moderation.
- **AI commentary:** one line per ball, with a template fallback so the feed never waits.
- **Ask the match:** answers come from stored match data; unsupported questions are refused.
- **Demo match:** an always-running simulated T20 with id `demo`.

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
TypeScript, React, Vite, Node.js, Express, `ws`, PostgreSQL, Vitest. LLM access goes through any OpenAI-compatible API. Redis is optional, for running multiple instances.

## Getting started
Requires Node.js, npm and Docker.

```bash
git clone https://github.com/hellosamyak/Krikbuzz krikbuzz
cd krikbuzz
npm install
cp .env.example .env    # fill in the values
docker compose up -d    # Postgres
npm run dev
```

### Environment variables
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `JWT_SECRET` | Token signing secret |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Seeded admin account |
| `SIM_INTERVAL_MS` | Delay between balls (default 2500, max 3000) |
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

## API
Protected routes use `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Health check |
| POST | `/api/auth/signup`, `/api/auth/login` | Get a token |
| GET | `/api/matches` | List matches |
| GET | `/api/matches/:id/balls?since=<seq>` | Balls after `seq` |
| POST | `/api/matches/:id/predictions` | `{innings, over, bucket}` |
| GET | `/api/matches/:id/leaderboard` | Rankings |
| POST | `/api/matches/:id/chat` | `{text}` |
| POST | `/api/matches/:id/ask` | `{question}` |
| POST | `/api/matches/:id/simulate` | Admin only |
| WS | `/ws?matchId=<id>&since=<seq>` | Live events |

## Project structure
```
shared/   types and cricket scoring logic
server/   API, WebSocket hub, simulator, AI
web/      React client
docs/     specifications
```
- [ ] Responsive, accessible UI
- [ ] Deployment and smoke tests
- [ ] Redis scaling, innings summary, PWA, push, voice
