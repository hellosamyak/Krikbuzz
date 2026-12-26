# Data, scoring, simulator

## Tables
- users(id, email unique, password_hash, name, role 'fan'|'admin', created_at)
- matches(id text pk, title, team_a, team_b, status, last_seq bigint, state jsonb)
- balls(match_id, seq, innings, over_no, ball_no, data jsonb, commentary, commentary_source, created_at; pk(match_id,seq); index(match_id,innings))
- predictions(id, match_id, user_id, innings, over_no, bucket, points null, created_at; unique(match_id,user_id,innings,over_no))
- chat(id, match_id, user_id, text, created_at)

Schema is one idempotent `schema.sql` run at boot, which also seeds match `demo` and the admin (ADMIN_EMAIL, ADMIN_PASSWORD).

## Ball JSON
```
{type:"ball", seq, matchId, innings, over, ball, batter, nonStriker, bowler,
 runs:{bat,extras}, extraType:null|"wide"|"noball"|"bye"|"legbye",
 wicket:null|{kind,player}, legal,
 score:{runs,wickets,overs:"12.3",runRate,target:null|n}, commentary}
```
`over` is 1-based. `ball` is the legal-ball slot 1..6 (a wide/no-ball keeps the same slot).

## Scoring (pure function in shared/: `apply(state, delivery) -> state`)
- Wide and no-ball are not legal balls and add 1 penalty run plus any runs taken.
- Overs = floor(legal/6) "." legal%6. Run rate = runs*6/legal, 2 dp, 0 if no legal balls.
- Byes and leg byes are extras, not batter runs. Wides are not balls faced.
- Strike swaps on odd runs actually run, and at over end.
- On a no-ball or wide the only wicket the simulator may produce is a run out.
- Run outs are not credited to the bowler. A bowler cannot bowl consecutive overs.
- Innings ends at 10 wickets, 120 legal balls, or target passed.

## Simulator
- T20, two fictional teams of 11 invented players.
- One delivery every SIM_INTERVAL_MS (default 2500, never above 3000), no pauses between overs or innings.
- After a chase ends, start a new game at once. `innings` keeps counting (3, 4, ...) so keys never collide; odd = batting first, even = chase.
- Seeded random from a pool of 4 game scripts, so games repeat and AI commentary can be cached.
- One transaction per ball: `SELECT ... FOR UPDATE` on the match row, apply, seq = last_seq+1, insert, update match, score predictions if the over ended (docs/game.md). Publish after commit.
- State lives in matches.state, so a restart resumes mid-over.
- Only the holder of a Postgres advisory lock (dedicated connection) runs the timer.
- Never overlap ticks: schedule the next with setTimeout after the current one finishes.

## Tests (required)
Wide, no-ball, leg bye, run out, over change strike, all out, target chased, overs formatting, state after 1000 random balls equals a recount from the ball list.
