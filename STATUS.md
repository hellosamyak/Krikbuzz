# Status
Done:
- Phase 8: responsive live shell, scoreboard, 200-ball feed, seq-aware socket hook and reconnect states.
- Keyboard-operable tabs, reduced-motion styling and polite announcements for key match events.
- Verified `npm run typecheck`, `npm run build`, and 360px browser smoke check.
Next: Implement prediction, ranks, chat and Ask panels.
Known issues:
- Full `npm test` needs PostgreSQL at `127.0.0.1:5433`; Docker is unavailable in this environment.
- Invalid LLM API keys leave template commentary intact; balls continue flowing.
- Queue uses the in-memory 20-second cadence; provider and Redis limits need live validation.
