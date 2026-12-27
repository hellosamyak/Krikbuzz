# Status
Done:
- Phase 10: API rate limits, security headers, request logging, and graceful shutdown.
- Added production Docker image and smoke checks for required routes and WebSocket resume.
- Updated README to describe current behavior and deployment.
- `npm test` passed (9 files, 48 tests); typecheck and build passed.
- Docker build and live smoke test passed.
Next: None.
Known issues: Docker build's development dependencies report 6 npm audit findings; production-only dependencies report none.
