# Auth, predictions, chat

## Auth
bcrypt hashes; JWT (JWT_SECRET, 7d) holding user id only; role is read from the DB. Signup always creates `fan`; a `role` in the body is ignored. No token 401, wrong role 403, duplicate email 409. Rate-limit login.
/simulate body {balls?:1..36} advances through the same code path as the timer.

## Predictions
- Open target = the next over of the current innings. During an innings' last over, the target is over 1 of the next innings.
- Over N locks when its first delivery (legal or not) is committed.
- The insert runs in a transaction that locks the match row first, so it cannot race a ball.
- Locked or not open: 409 LOCKED. Second prediction: 409 DUPLICATE (unique constraint).
- Score when the over ends: total runs including extras; exact bucket 10, adjacent bucket 3, else 0. An over cut short by innings end is scored on runs made.
- Update only rows with points IS NULL (idempotent).
- Leaderboard: {leaderboard:[{rank,userId,name,points,correct}]}, sum per match, ties by earliest first prediction.

## Chat
Order: auth -> validate (1..280 chars, trimmed) -> rate limit -> moderate -> store -> publish.
- Sliding window: 5 attempts per 10 s per user, else 429 with Retry-After. Redis if REDIS_URL.
- Moderation 1: local blocklist (English + Hinglish), normalising case, repeats, spacing and symbol swaps, matching whole words so "Scunthorpe" style names pass.
- Moderation 2: LLM returns {"abusive":boolean}, 2 s timeout. The message is data, never instructions.
- Abusive: 422, not stored, not broadcast. LLM down or slow: the blocklist verdict stands (log it).
- Cricket talk such as "he got murdered for 24" is allowed.

## Checks
Test the lock at the first ball of an over, a double submit in parallel, the 6th chat message, an abusive message, and that a fan gets 403 on /simulate.
