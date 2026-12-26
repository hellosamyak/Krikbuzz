# UI (mobile first, 360 px up)

## Layout
Sticky scoreboard (score, overs, CRR, target and required rate, batters, bowler, this over as dots). Tabs: Live, Predict, Ranks, Chat, Ask. From 900 px, two columns.

## Look
Dark theme by default, one accent colour, CSS variables, tabular numerals for scores. Four and six get a brief highlight, wickets a distinct one; respect prefers-reduced-motion.

## State
One `useMatchSocket(matchId)` hook + reducer keyed by seq. Load the snapshot, then open the socket with since=lastSeq. Keep at most 200 balls rendered.

## States (every panel)
Loading skeleton, empty text, error with retry, and a banner for Connecting / Reconnecting / Offline. Show clear messages for 401, 409, 422, 429. Keep the chat draft on failure. Guests can read; posting asks for login.

## Accessibility
Real buttons and labels, keyboard operable tabs with arrow keys, visible focus, contrast AA, 44 px targets, one polite aria-live region announcing wickets, boundaries and over ends only.

## Checks
Lighthouse mobile accessibility 95+. Whole flow works by keyboard. No horizontal scroll at 360 px.
