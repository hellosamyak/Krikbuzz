# Status
Done:
- Phase 3 Realtime: bus, ordered WS catch-up/gap-fill, heartbeat, and slow-client handling.
- 500-socket load check: 500/500 synced; commit-to-receive p50 14ms, p95 47ms.
- Phase 4 Auth: signup/login, DB-backed roles, and admin-only `/simulate`.
- Phase 5 Predictions: delivery-based locking, transaction-safe scoring, leaderboard, and WS event.
- Verified `npm test` (37/37), `npm run typecheck`, and `npm run build`.
Next: Phase 6 Chat.
Known issues:
- Docker is unavailable; local PostgreSQL is used for testing.
