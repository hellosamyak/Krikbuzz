# Status
Done:
- Added innings summaries: 3 code-computed highlights at innings end, stored once per innings in `innings_summaries`.
- Summary generation runs off the ball path; template is stored/published first, then upgraded by LLM with the shared number check.
- Published `innings_summary` on the bus, included `summaries` in the match snapshot, and rendered them in Live.
- Added unit and integration tests (template fallback, number rejection, once-per-innings, WS and snapshot delivery).
Next: None.
Known issues: None.
Checks: `npm test` (55 passed), `npm run typecheck`, `npm run build`, `npm run fanout` all pass.
