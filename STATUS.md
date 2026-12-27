# Status
Done:
- Added Web Speech API voice input to Ask (`lang="en-IN"`): accessible mic button with listening state, transcript fills the question for manual submit, hidden when unsupported, with denied-permission and no-speech messages.
- Replaced exact player-name lookup with tolerant squad matching (case/punctuation/possessive, unique short names, one-edit typos) that refuses ambiguous or unknown names; used it in both LLM intent resolution and the keyword fallback.
- Added mocked-recognizer tests for the voice controller/button and unit tests for tolerant and ambiguous player matching.
Next: None.
Known issues: None.
Checks: `npm test` (65 passed), `npm run typecheck`, `npm run build` all pass.
