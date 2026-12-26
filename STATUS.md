# Status
Done:
- Phases 3–6: realtime, auth, predictions, and moderated chat.
- Added `npm run llm:check` to probe configured primary and fallback moderation providers without printing keys.
- Verified `npm test` (44/44), `npm run typecheck`, and `npm run build`.
Next: Continue with the remaining AI features.
Known issues:
- The automated suite uses the local rate limiter; Redis-backed limiting needs separate Redis validation.
- `npm run llm:check` requires both provider configurations to test both endpoints.
