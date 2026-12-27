# API and WebSocket

## Required (exact)
- GET /api/health -> {"status":"ok"}
- POST /api/auth/signup {email,password,name}, POST /api/auth/login {email,password} -> {token,user} (Bearer)
- GET /api/matches -> {matches:[...]}
- GET /api/matches/:id/balls?since=<seq> -> {balls:[...]} all with seq > since, ascending, never truncated (query in pages, stream if large)
- WS /ws?matchId=<id>&since=<seq>
- POST /api/matches/:id/predictions {innings,over,bucket:"0-5"|"6-10"|"11+"}
- GET /api/matches/:id/leaderboard
- POST /api/matches/:id/chat {text}
- POST /api/matches/:id/ask {question} -> {answer}
- POST /api/matches/:id/simulate (admin)

## Extra
- GET /api/matches/:id -> {match, state, openPrediction:{innings,over}, lastSeq, recentBalls (30), summaries}
- GET /api/matches/:id/chat -> last 50

## WS messages
`ball` (docs/engine.md) · `commentary` {ballSeq,text} · `innings_summary` {innings,highlights,source} · `chat` {id,name,text,at} · `leaderboard` {top} · `synced` {lastSeq}
Only `ball` carries a field called `seq`.

## Catch-up without gaps or duplicates
1. Register the socket and buffer live balls for it.
2. If `since` was given, send balls with seq > since from the DB, in order. If omitted, skip.
3. Flush the buffer, dropping seq <= last sent. Send `synced`. Go live.
4. Per socket keep lastSent. If a live ball has seq > lastSent+1, fill the gap from the DB first.
Sends for one socket go through a single ordered queue.

## Fan-out
- Rooms by matchId. Stringify once per event.
- Ping every 30 s; terminate dead sockets and those with bufferedAmount > 1 MB (they resume with `since`).
- All events go through `bus.publish/subscribe`: in-memory by default, Redis if REDIS_URL is set.

## Client
Reconnect with exponential backoff and jitter (0.5 to 8 s), passing the last applied seq. Ignore seq <= last. Reconnect on `online` and when the tab becomes visible.

## Checks
- Drop a client for 10 s, reconnect with since: seqs contiguous, no duplicates.
- Connect while balls are being written: same result.
- 500 sockets: commit-to-receive p95 under 1 s (scripts/load.mjs, print p50/p95).
