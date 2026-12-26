# Start here

## Setup
1. Unzip into an empty folder, then `git init` and commit.
2. Use OpenCode (it loads AGENTS.md automatically). Other tools: point their rules file at AGENTS.md.
3. Get a free LLM key for the app (Gemini, Groq or OpenRouter) and check your actual limits in that provider's console.
4. Paste the prompts from PROMPTS.md in order.

## Saving tokens
- New session for each phase; STATUS.md carries the context over.
- Do not add docs/*.md to the tool's always-loaded instructions.
- Paste only the failing lines of logs.
- Use your strongest model for phases 1, 3, 5 and reviews; a cheaper one is fine for UI and scaffolding.

## Deploy
Deploy a bare version after phase 3, so hosting problems appear early. You need one always-running Node process (WebSockets and the simulator; serverless will not do) and managed Postgres. If your free host sleeps when idle, the match stops being "always live". The demo writes about 29,000 balls a day, so watch the database size.

## Judgement calls I made (change the docs if your brief says otherwise)
- "3 for the next one" = either adjacent bucket.
- Predictions are for the following over, so fans have about one over to choose.
- `over` is 1-based.
- Response wrappers such as {matches} and {leaderboard} are my choice; the brief does not fix them.

## Before interviews, be able to explain
1. How reconnect avoids gaps and duplicates.
2. How a prediction cannot race the first ball of an over.
3. Why the LLM never produces a number in Ask.
4. How commentary stays off the live path and within free limits.
5. What changes with two instances (Redis, one simulator leader).
6. Your measured p95 latency, with the number of sockets.
