# Prompts (for you; do not attach this file)

One phase = one new session. Plan mode first for phases 1, 3 and 5, then build. Commit after each pass.

**0 Scaffold**
Read docs/engine.md "Tables". Create the workspaces, scripts, schema.sql, seed, env loading, .env.example, docker-compose for Postgres, GET /api/health. Check: dev boots and health returns ok.

**1 Engine**
Read docs/engine.md. Build shared/ types and the scoring function with its tests first. No server or DB code.

**2 Simulator**
Read docs/engine.md "Simulator" and docs/realtime.md REST. Build the transactional ball writer, simulator, advisory lock, GET matches, match snapshot and balls. Check: balls grow, restart resumes, seqs contiguous.

**3 Realtime**
Read docs/realtime.md. Build the bus (in-memory), /ws hub with catch-up, integration tests for its checks, and scripts/load.mjs. Run it and report p95.

**4 Auth**
Read docs/game.md "Auth". Build signup, login, middleware, roles, /simulate, with tests.

**5 Predictions**
Read docs/game.md "Predictions". Implement with scoring inside the ball transaction, leaderboard and its WS event. Test lock races and scoring.

**6 Chat**
Read docs/game.md "Chat" and docs/ai.md "Client". Build the LLM client, rate limiter, moderation, chat routes and event, with tests using the fake client.

**7 AI**
Read docs/ai.md. Build commentary queue and cache, then Ask. Test every check listed.

**8 Live UI**
Read docs/ui.md and the message shapes in docs/realtime.md and docs/engine.md. Build shell, scoreboard, feed and socket hook.

**9 Fan UI**
Read docs/ui.md. Build login/signup, Predict, Ranks, Chat, Ask and all panel states. Then do the accessibility pass.

**10 Ship**
Add scripts/smoke.mjs that takes BASE_URL and tests every required endpoint and WS resume. Add Dockerfile, rate limits, security headers, request logging, graceful shutdown, README with architecture diagram and design decisions.

**11 Extras (one per session, only after 10 passes)**
- Redis bus + shared rate limit; run 2 instances; prove a ball reaches clients on both.
- Innings summary (docs/ai.md).
- PWA with offline scorecard.
- Wicket push notifications (Web Push).
- Voice Ask (Web Speech API, hidden if unsupported).

## When something breaks
"Bug: <what you did>, expected <x>, got <y>. Error: <only the relevant lines>. Write a failing test, fix the cause, change nothing else."

## Review (new session, after phases 5 and 10)
"Review <folder> against docs/<file>.md. List only real defects with file:line and a failing scenario. Change nothing."
