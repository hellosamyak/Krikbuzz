# Krikbuzz Live
Real-time cricket match centre. Demo match id `demo`, simulated, runs forever.

## Stack
TypeScript, npm workspaces: `shared/` (types, pure cricket logic), `server/` (Express, `ws`, `pg` with plain SQL, zod, bcryptjs, jsonwebtoken), `web/` (React, Vite, plain CSS). Postgres. Tests: vitest. Production: server serves `web/dist` (one origin). No ORM, no UI kit. Ask before adding other dependencies.

## Commands
`npm run dev` | `npm test` | `npm run typecheck` | `npm run build`

## Specs (read ONLY the one the task names)
docs/engine.md (data, scoring, simulator) · docs/realtime.md (API, WS) · docs/game.md (auth, predictions, chat) · docs/ai.md · docs/ui.md

## Invariants
1. The database is the source of truth; `seq` is per match, strictly increasing, never reused.
2. A ball is committed, then broadcast. No LLM call sits in that path.
3. Roles and locks are enforced on the server.
4. Every input is zod-validated; SQL is parameterised. Errors: `{error:{code,message}}`.
5. Secrets come from env; keep `.env.example` current.
6. The required API paths and field names in docs/realtime.md must not change.

## Working rules
- Small diffs. Do not reread unchanged files or print whole files back.
- Done means `npm test` and `npm run typecheck` pass and the task's checks were run.
- If a check fails twice for the same reason, stop and explain.
- Finish by rewriting STATUS.md (max 10 lines: done, next, known issues).
