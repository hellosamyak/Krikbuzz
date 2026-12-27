# Status
Done:
- Phase 7: template-backed commentary queue, hashed cache, batched AI upgrades, and Ask.
- Ask mapping, keyword fallback, zod validation, and code-only answer templates.
- Verified `npm test` (47/47), `npm run typecheck`, and `npm run build`.
Next: Continue with UI phase 8 features.
Known issues:
- Invalid LLM API keys leave template commentary intact; balls continue flowing.
- Queue uses the in-memory 20-second cadence; provider and Redis limits need live validation.
