import { useRef, useState, type KeyboardEvent } from 'react';
import type { BallData, MatchState } from '@krikbuzz/shared';
import { useMatchSocket } from './useMatchSocket';

const tabs = ['Live', 'Predict', 'Ranks', 'Chat', 'Ask'] as const;
type Tab = (typeof tabs)[number];

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function getBallLabel(ball: BallData): string {
  if (ball.wicket) return `Wicket: ${ball.wicket.player}`;
  if (ball.runs.bat === 4) return 'Four';
  if (ball.runs.bat === 6) return 'Six';
  const total = ball.runs.bat + ball.runs.extras;
  return total === 0 ? 'Dot ball' : `${total} ${total === 1 ? 'run' : 'runs'}`;
}

function ballStyle(ball: BallData): string {
  if (ball.wicket) return 'wicket';
  if (ball.runs.bat === 4) return 'four';
  if (ball.runs.bat === 6) return 'six';
  return ball.runs.bat + ball.runs.extras === 0 ? 'dot' : 'runs';
}

function Scoreboard({
  state,
  balls,
  teamA,
  teamB,
}: {
  state: MatchState;
  balls: BallData[];
  teamA: string;
  teamB: string;
}) {
  const latest = balls[balls.length - 1];
  const innings = latest?.innings ?? state.innings;
  const legalBalls = latest
    ? Number(latest.score.overs.split('.')[0]) * 6 + Number(latest.score.overs.split('.')[1] ?? 0)
    : state.legalBalls;
  const runs = latest?.score.runs ?? state.runs;
  const wickets = latest?.score.wickets ?? state.wickets;
  const overs = latest?.score.overs ?? formatOvers(state.legalBalls);
  const runRate = latest?.score.runRate
    ?? (legalBalls ? (runs * 6) / legalBalls : 0);
  const target = latest?.score.target ?? state.target;
  const ballsRemaining = Math.max(0, 120 - legalBalls);
  const runsNeeded = target === null ? null : Math.max(0, target - runs);
  const requiredRate = runsNeeded === null || ballsRemaining === 0
    ? null
    : (runsNeeded * 6) / ballsRemaining;
  const currentOver = latest
    ? balls.filter((ball) => ball.innings === latest.innings && ball.over === latest.over)
    : [];
  const battingTeam = innings % 2 === state.innings % 2
    ? state.battingTeam || teamA
    : state.battingTeam === teamA ? teamB : teamA;

  return (
    <section className="scoreboard" aria-label="Match scoreboard">
      <div className="scoreboard-top">
        <div>
          <p className="eyebrow">INNINGS {innings}</p>
          <h1>{battingTeam}</h1>
        </div>
        <div className="score-total" aria-label={`${runs} for ${wickets}`}>
          <strong>{runs}<span>/{wickets}</span></strong>
          <span className="overs">({overs} ov)</span>
        </div>
      </div>

      <div className="score-metrics">
        <div><span>CRR</span><strong>{runRate.toFixed(2)}</strong></div>
        <div><span>TARGET</span><strong>{target ?? '—'}</strong></div>
        <div><span>REQUIRED</span><strong>{requiredRate === null ? '—' : requiredRate.toFixed(2)}</strong></div>
      </div>

      <div className="score-details">
        <div className="player-list">
          <p className="eyebrow">AT THE CREASE</p>
          <p><span className="player-mark">●</span> {latest?.batter ?? state.striker}</p>
          <p><span className="player-mark">○</span> {latest?.nonStriker ?? state.nonStriker}</p>
        </div>
        <div className="bowler">
          <p className="eyebrow">BOWLING</p>
          <p>{latest?.bowler ?? state.bowler}</p>
        </div>
      </div>

      <div className="this-over">
        <span className="eyebrow">THIS OVER</span>
        <div className="over-balls" aria-label="This over">
          {currentOver.length === 0
            ? <span className="muted">Waiting for first ball</span>
            : currentOver.map((ball) => (
              <span
                className={`over-ball ${ballStyle(ball)}`}
                key={ball.seq}
                aria-label={`${getBallLabel(ball)}, over ${ball.over}, ball ${ball.ball}`}
                title={getBallLabel(ball)}
              >
                {ball.wicket ? 'W' : ball.runs.bat === 4 ? '4' : ball.runs.bat === 6 ? '6' : ball.runs.bat + ball.runs.extras || '·'}
              </span>
            ))}
        </div>
      </div>
      <p className="matchup">{teamA}<span>v</span>{teamB}</p>
    </section>
  );
}

function BallFeed({ balls }: { balls: BallData[] }) {
  if (balls.length === 0) {
    return <div className="empty-state">The first delivery will appear here.</div>;
  }

  return (
    <ol className="feed-list">
      {[...balls].reverse().map((ball) => (
        <li className={`feed-item ${ballStyle(ball)}`} key={ball.seq}>
          <span className="feed-over">{ball.over}.{ball.ball}</span>
          <span className="feed-marker" aria-hidden="true">
            {ball.wicket ? 'W' : ball.runs.bat === 4 ? '4' : ball.runs.bat === 6 ? '6' : ball.runs.bat + ball.runs.extras || '·'}
          </span>
          <span className="feed-copy">
            <strong>{ball.commentary || getBallLabel(ball)}</strong>
            <span>{ball.batter} · {ball.bowler}</span>
          </span>
          <span className="feed-score">{ball.score.runs}/{ball.score.wickets}</span>
        </li>
      ))}
    </ol>
  );
}

function LoadingPanel() {
  return (
    <div className="loading-panel" aria-label="Loading match">
      <span className="skeleton skeleton-title" />
      <span className="skeleton skeleton-score" />
      <span className="skeleton skeleton-row" />
      <span className="skeleton skeleton-row" />
    </div>
  );
}

function TabPlaceholder({ tab }: { tab: Exclude<Tab, 'Live'> }) {
  const descriptions: Record<Exclude<Tab, 'Live'>, string> = {
    Predict: 'Predictions will be available here.',
    Ranks: 'The leaderboard will be available here.',
    Chat: 'Match chat will be available here.',
    Ask: 'Ask about the match here.',
  };
  return (
    <section className="panel placeholder-panel" aria-label={tab}>
      <p className="eyebrow">KRIKBUZZ LIVE</p>
      <h2>{tab}</h2>
      <p className="empty-state">{descriptions[tab]}</p>
    </section>
  );
}

export function App() {
  const [activeTab, setActiveTab] = useState<Tab>('Live');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const {
    snapshot,
    balls,
    loading,
    error,
    connection,
    announcement,
    retry,
  } = useMatchSocket('demo');

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === undefined) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setActiveTab(nextTab);
    tabRefs.current[nextIndex]?.focus();
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="/" aria-label="Krikbuzz Live home">
          <span className="brand-mark">K</span>
          <span>KRIKBUZZ<span className="brand-light"> LIVE</span></span>
        </a>
        <span className="header-match">MATCH CENTRE <span>·</span> DEMO</span>
      </header>

      <div className={`connection-banner ${connection}`} role="status">
        <span className="connection-dot" aria-hidden="true" />
        {connection === 'connected' && 'Live · connected'}
        {connection === 'connecting' && 'Connecting to live match…'}
        {connection === 'reconnecting' && 'Reconnecting to live match…'}
        {connection === 'offline' && 'You’re offline · live updates paused'}
      </div>

      <nav className="tabs" role="tablist" aria-label="Match centre">
        {tabs.map((tab, index) => (
          <button
            aria-controls={`panel-${tab.toLowerCase()}`}
            aria-selected={activeTab === tab}
            className={`tab ${activeTab === tab ? 'selected' : ''}`}
            id={`tab-${tab.toLowerCase()}`}
            key={tab}
            onClick={() => setActiveTab(tab)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
            ref={(element) => { tabRefs.current[index] = element; }}
            role="tab"
            tabIndex={activeTab === tab ? 0 : -1}
            type="button"
          >
            {tab}
          </button>
        ))}
      </nav>

      <main
        aria-labelledby={`tab-${activeTab.toLowerCase()}`}
        className="tab-panel"
        id={`panel-${activeTab.toLowerCase()}`}
        role="tabpanel"
        tabIndex={0}
      >
        {activeTab !== 'Live' ? (
          <TabPlaceholder tab={activeTab} />
        ) : loading ? (
          <div className="live-layout">
            <LoadingPanel />
            <section className="panel feed-panel" aria-label="Ball-by-ball feed">
              <h2>Ball by ball</h2>
              <LoadingPanel />
            </section>
          </div>
        ) : error && !snapshot ? (
          <section className="panel error-panel" role="alert">
            <span className="error-icon" aria-hidden="true">!</span>
            <h2>We couldn’t load this match</h2>
            <p>{error}</p>
            <button className="button-primary" onClick={retry} type="button">Try again</button>
          </section>
        ) : snapshot ? (
          <div className="live-layout">
            <Scoreboard
              balls={balls}
              state={snapshot.state}
              teamA={snapshot.match.teamA}
              teamB={snapshot.match.teamB}
            />
            <section className="panel feed-panel" aria-label="Ball-by-ball feed">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">THE ACTION</p>
                  <h2>Ball by ball</h2>
                </div>
                <span className="feed-count">{balls.length} {balls.length === 1 ? 'BALL' : 'BALLS'}</span>
              </div>
              {error && <p className="inline-error" role="alert">{error}</p>}
              <BallFeed balls={balls} />
            </section>
          </div>
        ) : null}
      </main>

      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
      <footer className="site-footer">Live cricket, one ball at a time.</footer>
    </div>
  );
}
