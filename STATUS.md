# Status
Done (Phase 1 Engine):
- shared/src/types.ts: BallData, Delivery, MatchState, Score, Wicket, ExtraType, HealthResponse/ApiError.
- shared/src/scoring.ts: pure apply(state, delivery), createInitialState, startNextInnings, getScore, formatOvers, formatRunRate, canBowl, createBallData; enforces extras/penalty, strike rotation, wicket/bowler rules, innings end.
- shared/src/scoring.test.ts: required wide, no-ball, leg bye, run out, over-end strike, all out, target chase, 120 balls, overs/run rate, purity, and 1000 random balls recount.
Verified: npm test (14 passed), npm run typecheck, npm run build. No server or DB code changed.
Next: Phase 2 Simulator (transactional ball writer, advisory lock, GET matches, snapshot/balls).
Known issues: Docker absent; local verification uses temporary Postgres 18 on 127.0.0.1:5433 via .env.
