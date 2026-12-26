# Status
Done:
- Phase 3 Realtime: in-memory bus, ordered WS catch-up/gap-fill, heartbeat and slow-client handling.
- Realtime integration checks pass, including the 10-second drop/reconnect, concurrent writes, gap-fill, and shared fan-out serialization checks.
- 500-socket load check: 500/500 synced; commit-to-receive p50 14ms, p95 47ms, max 53ms.
- Phase 4 Auth completed; signup/login, DB-backed roles, and `/simulate` integration tests pass (5/5); typecheck passes.
Next: Phase 5 Predictions.
Known issues:
- `npm test` has three failures in existing predictions tests (open-over expectation, duplicate ball seq, and unexpected 409); 31 other tests passed.
- Docker is unavailable; local PostgreSQL is used for testing.
