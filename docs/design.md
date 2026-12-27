# Design: stadium scoreboard (replaces "Look" in ui.md; states and accessibility rules there still apply)

## Colour (CSS variables, no others, no gradients except the tile split)

--ink #000000 page · --sage #839788 scoreboard band, four · --cream #EEE0CB text, flip tiles, wicket · --taupe #BAA898 secondary text, rules · --sky #BFD7EA prediction, six, links, focus
On sage, cream and sky use ink text. Never put cream text on sage or sky. Errors: cream block, "Error" word and icon.

## Type

Big Shoulders Display 700/900: score, team, headings, bucket buttons. Barlow 400/500/600: everything else. Sentence case, no tracked caps, tabular numerals. Self-host both fonts.

## Shape

Square blocks and full-width bands. No card grid, shadows or glows. Radius 0, except 3px on score tiles. 2px borders.

## Live screen, phone

1. Wordmark and connection/simulated status.
2. Sage band: team, innings, score as split flip tiles (cream, ink digits); wickets as an inverted tile; overs, run rate; target and required rate in a chase.
3. Batters (striker \*) and bowler.
4. Over strip: one square per ball, dashed for legal balls left, extra squares for wides/no-balls.
5. Sky prediction block for the open over, usable without leaving Live; shows pick, locked and result states. Guests see a login prompt.
6. Feed. Wicket: cream block, "Out". Four: sage square. Six: sky square. Always show the number or word too.
7. Bottom nav, 5 sections; active is cream with ink text.

## Desktop (from 900px)

Full-width band with score left and a runs-per-over bar chart right (current over outlined, with a text alternative). Below: feed, and a side column with prediction and players. Tabs for Predict, Ranks, Chat, Ask stay reachable at the top.

## Other sections

Ranks: rows like a scoreboard, rank as large numeral, own row cream. Chat: flat rows, name bold, no bubbles. Ask: one large input, answer as a cream block, suggested questions as buttons.

## Motion

Only a tile flip (200ms) when its digit changes and one wicket wipe. None under prefers-reduced-motion.
