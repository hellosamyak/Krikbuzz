# Status
Done:
- Added Redis pub/sub bus (`REDIS_URL`; in-memory default) with per-match rooms, startup connect, and clean shutdown.
- Verified shared Redis chat rate limit across instances.
- Added Redis service to `docker-compose.yml` and updated README/script docs.
- Added `scripts/fanout.mjs` (`npm run fanout`): spawns two instances, checks single simulator, ball/chat fan-out, shared chat limit, and no duplicates.
Next: None.
Known issues: None.
Checks: `npm test` (52 passed), `npm run typecheck`, `npm run build`, `npm run fanout` all pass.
