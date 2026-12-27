import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { BallData, MatchState } from '@krikbuzz/shared';
import {
  AskPanel,
  AuthPanel,
  ChatPanel,
  PredictPanel,
  RanksPanel,
  clearFanSession,
  persistFanSession,
  restoreFanSession,
  type AuthMode,
  type FanSession,
} from './FanPanels';
import { useMatchSocket, type InningsSummaryData } from './useMatchSocket';

const tabs = ['Live', 'Predict', 'Ranks', 'Chat', 'Ask'] as const;
type Tab = (typeof tabs)[number];

interface MatchOption {
  id: string;
  title: string;
  source: string;
}

interface PredictionTarget {
  innings: number;
  over: number;
}

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function isMatchList(value: unknown): value is { matches: MatchOption[] } {
  return typeof value === 'object'
    && value !== null
    && 'matches' in value
    && Array.isArray(value.matches)
    && value.matches.every((match: unknown) => (
      typeof match === 'object'
      && match !== null
      && 'id' in match && typeof match.id === 'string'
      && 'title' in match && typeof match.title === 'string'
      && 'source' in match && typeof match.source === 'string'
    ));
}

function predictionTarget(state: MatchState, balls: BallData[]): PredictionTarget {
  if (state.status !== 'live') return { innings: state.innings + 1, over: 1 };
  const latest = balls[balls.length - 1];
  const innings = latest?.innings ?? state.innings;
  const currentOver = latest?.innings === innings
    ? latest.over
    : Math.floor(state.legalBalls / 6);
  return currentOver >= 20
    ? { innings: innings + 1, over: 1 }
    : { innings, over: currentOver + 1 };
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

function getOverTotals(balls: BallData[], innings: number): Array<{ over: number; runs: number }> {
  const totals = new Map<number, number>();
  for (const ball of balls) {
    if (ball.innings === innings) {
      totals.set(ball.over, (totals.get(ball.over) ?? 0) + ball.runs.bat + ball.runs.extras);
    }
  }
  return [...totals].map(([over, runs]) => ({ over, runs })).sort((a, b) => a.over - b.over);
}

export function Scoreboard({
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
  const innings = state.innings;
  const legalBalls = state.legalBalls;
  const runs = state.runs;
  const wickets = state.wickets;
  const overs = formatOvers(legalBalls);
  const runRate = legalBalls ? (runs * 6) / legalBalls : 0;
  const target = state.target;
  const ballsRemaining = Math.max(0, 120 - legalBalls);
  const runsNeeded = target === null ? null : Math.max(0, target - runs);
  const requiredRate = runsNeeded === null || ballsRemaining === 0
    ? null
    : (runsNeeded * 6) / ballsRemaining;
  const battingTeam = innings % 2 === state.innings % 2
    ? state.battingTeam || teamA
    : state.battingTeam === teamA ? teamB : teamA;
  const inningsLabel = innings % 2 === 1 ? '1st innings' : '2nd innings';
  const overTotals = getOverTotals(balls, innings);
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const maximumOverRuns = Math.max(1, ...overTotals.map((over) => over.runs));
  const chartDescription = overTotals.length
    ? overTotals.map(({ over, runs }) => `over ${over}: ${runs} runs`).join(', ')
    : 'Over-by-over scoring is unavailable because no deliveries have been received.';
  const isChase = innings % 2 === 0;
  const chaseDetails = isChase && target !== null;

  return (
    <section className="scoreboard" aria-label="Match scoreboard">
      <div className="scoreboard-content">
        <div className="scoreboard-summary">
          <div className="scoreboard-heading">
            <h1>{battingTeam}</h1>
            <span>{inningsLabel}</span>
          </div>
          <p className="sr-only">{teamA} versus {teamB}</p>
          <div className="score-reading">
            <span className="sr-only">{runs} runs for {wickets} wickets</span>
            <span aria-hidden="true" className="score-run-tiles">
              {String(runs).split('').map((digit, index) => (
                <span className="score-run-tile" key={`${digit}-${index}`}>{digit}</span>
              ))}
            </span>
            <span aria-hidden="true" className="score-wicket-tile">/{wickets}</span>
            <span className="score-overs"><strong>{overs}</strong><span>overs</span></span>
          </div>
          <div className="score-metrics">
            <span>Run rate <strong>{runRate.toFixed(2)}</strong></span>
            {chaseDetails && (
              <>
                <span>Target <strong>{target}</strong></span>
                <span>Required <strong>{requiredRate === null ? '—' : requiredRate.toFixed(2)}</strong></span>
              </>
            )}
            {isChase && target === null && <span>Chase target unavailable</span>}
            {!isChase && <span>Batting first</span>}
          </div>
        </div>
        <div className="over-chart">
          <h2>Runs in each over</h2>
          <div
            aria-label={chartDescription}
            className="over-chart-bars"
            role="img"
          >
            {overTotals.length === 0 ? (
              <span className="chart-empty">Over scoring unavailable</span>
            ) : overTotals.map(({ over, runs: overRuns }) => (
              <div className="over-chart-column" key={over}>
                <span className="over-chart-value">{overRuns}</span>
                <span
                  className={`over-chart-bar ${over === currentOver ? 'current' : ''}`}
                  style={{ height: `${Math.max(4, (overRuns / maximumOverRuns) * 100)}%` }}
                />
                <span className="over-chart-label">{over}</span>
              </div>
            ))}
          </div>
          {overTotals.length > 0 && (
            <p className="chart-caption">
              Overs {overTotals[0].over} to {overTotals[overTotals.length - 1].over}
              {overTotals[0].over > 1
                ? ' shown; earlier overs are unavailable.'
                : overTotals.some((over) => over.over === currentOver)
                  ? '. The outlined bar is in play.'
                  : `. Current over ${currentOver} has no delivery data yet.`}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export function MatchDetails({ state }: { state: MatchState }) {
  return (
    <section aria-label="Players at the crease" className="match-details">
      <div className="player-list">
        <h2>At the crease</h2>
        {state.wickets >= 10 ? (
          <p>All out</p>
        ) : (
          <>
            <p><strong>{state.striker} *</strong></p>
            <p>{state.nonStriker}</p>
          </>
        )}
      </div>
      <div className="bowler">
        <h2>Bowling</h2>
        <p>{state.bowler}</p>
      </div>
    </section>
  );
}

export function OverStrip({ state, balls }: { state: MatchState; balls: BallData[] }) {
  const innings = state.innings;
  const over = Math.floor(state.legalBalls / 6) + 1;
  const deliveries = balls.filter((ball) => ball.innings === innings && ball.over === over);
  const remainingLegalBalls = Math.max(0, 6 - deliveries.filter((ball) => ball.legal).length);

  return (
    <section aria-label={`Over ${over}`} className="this-over">
      <h2>Over {over}</h2>
      <div className="over-balls">
        {deliveries.map((ball) => {
          const label = ball.wicket
            ? 'W'
            : ball.runs.bat === 4 ? '4'
              : ball.runs.bat === 6 ? '6'
                : String(ball.runs.bat + ball.runs.extras);
          const extra = ball.extraType ? `, ${ball.extraType}` : '';
          return (
            <span
              aria-label={`${getBallLabel(ball)}${extra}, ${formatBallPosition(ball)}`}
              className={`over-ball ${ballStyle(ball)}${ball.legal ? '' : ' extra'}`}
              key={ball.seq}
              title={`${getBallLabel(ball)}${extra}`}
            >
              {label}
            </span>
          );
        })}
        {Array.from({ length: remainingLegalBalls }, (_, index) => (
          <span
            aria-label="Legal ball remaining"
            className="over-ball remaining"
            key={`remaining-${index}`}
          />
        ))}
      </div>
    </section>
  );
}

export function BallFeed({ balls }: { balls: BallData[] }) {
  if (balls.length === 0) {
    return <div className="empty-state">The first delivery will appear here.</div>;
  }

  return (
    <ol className="feed-list">
      {[...balls].reverse().map((ball) => (
        <li className={`feed-item ${ballStyle(ball)}`} key={ball.seq}>
          <span className="feed-over">{formatBallPosition(ball)}</span>
          <span className="feed-marker" aria-hidden="true">
            {ball.wicket ? 'Out' : ball.runs.bat === 4 ? '4' : ball.runs.bat === 6 ? '6' : ball.runs.bat + ball.runs.extras || '0'}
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

export function formatBallPosition(ball: Pick<BallData, 'over' | 'ball'>): string {
  return `${ball.over - 1}.${ball.ball}`;
}

export function InningsSummary({ summaries }: { summaries: InningsSummaryData[] }) {
  if (summaries.length === 0) return null;
  return (
    <>
      {summaries.map((summary) => (
        <section
          aria-label={`Innings ${summary.innings} summary`}
          className="panel summary-panel"
          key={summary.innings}
        >
          <div className="panel-heading">
            <div>
              <p className="eyebrow">INNINGS RECAP</p>
              <h2>{summary.innings % 2 === 1 ? '1st' : '2nd'} innings summary</h2>
            </div>
            <span className="panel-tag">{summary.source === 'ai' ? 'AI' : 'AUTO'}</span>
          </div>
          <ul className="summary-list">
            {summary.highlights.map((line, index) => (
              <li key={`${summary.innings}-${index}`}>{line}</li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function LoadingPanel() {
  return (
    <div aria-busy="true" aria-label="Loading match" className="loading-panel" role="group">
      <span className="sr-only">Loading live match details.</span>
      <span className="skeleton skeleton-title" />
      <span className="skeleton skeleton-score" />
      <span className="skeleton skeleton-row" />
      <span className="skeleton skeleton-row" />
    </div>
  );
}

export function App() {
  const [activeTab, setActiveTab] = useState<Tab>('Live');
  const [matches, setMatches] = useState<MatchOption[]>([
    { id: 'demo', title: 'Krikbuzz Live Demo', source: 'demo' },
  ]);
  const [matchId, setMatchId] = useState('demo');
  const [matchesError, setMatchesError] = useState('');
  const [session, setSession] = useState<FanSession | null>(restoreFanSession);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [sessionNotice, setSessionNotice] = useState('');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const authTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeMatch = matches.find((match) => match.id === matchId);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/matches', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Match list request failed (${response.status}).`);
        const body: unknown = await response.json();
        if (!isMatchList(body)) throw new Error('The match list response was incomplete.');
        setMatches(body.matches);
        if (!body.matches.some((match) => match.id === matchId)) setMatchId('demo');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setMatchesError(error instanceof Error ? error.message : 'Unable to load matches.');
      });
    return () => controller.abort();
  }, []);
  const {
    snapshot,
    balls,
    loading,
    error,
    connection,
    announcement,
    chatMessages,
    leaderboardVersion,
    summaries,
    retry,
  } = useMatchSocket(matchId);

  function openAuth(mode: AuthMode = 'login') {
    setAuthMode(mode);
    setAuthOpen(true);
  }

  function handleAuthenticated(nextSession: FanSession) {
    setSession(nextSession);
    setSessionNotice(persistFanSession(nextSession) ?? '');
    setAuthOpen(false);
    window.requestAnimationFrame(() => authTriggerRef.current?.focus());
  }

  function signOut() {
    setSession(null);
    setSessionNotice(clearFanSession() ?? '');
    window.requestAnimationFrame(() => authTriggerRef.current?.focus());
  }

  function closeAuth() {
    setAuthOpen(false);
    window.requestAnimationFrame(() => authTriggerRef.current?.focus());
  }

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
          <span>Krikbuzz</span>
        </a>
        <div className="match-picker">
          <label htmlFor="match-select">Match</label>
          <select
            id="match-select"
            onChange={(event) => setMatchId(event.target.value)}
            value={matchId}
          >
            {matches.map((match) => (
              <option key={match.id} value={match.id}>
                {match.source === 'replay' ? 'Replay · ' : ''}{match.title}
              </option>
            ))}
          </select>
          {matchesError && <span className="match-list-error" role="alert">{matchesError}</span>}
        </div>
        <div className={`connection-banner ${connection}`}>
          <span className="connection-dot" aria-hidden="true" />
          {connection === 'connected' && 'Live · connected'}
          {connection === 'connecting' && 'Connecting to live match…'}
          {connection === 'reconnecting' && 'Reconnecting to live match…'}
          {connection === 'offline' && 'You’re offline · live updates paused'}
          {activeMatch?.source === 'replay' ? (
            <span className="demo-match-label">
              Replay · <a href="https://cricsheet.org/" rel="noopener noreferrer" target="_blank">Cricsheet</a> (CC BY 4.0)
            </span>
          ) : (
            <span className="demo-match-label">Simulated demo match</span>
          )}
        </div>
        <div className="header-actions">
          {session ? (
            <>
              <span className="signed-in-name">Hi, {session.user.name}</span>
              <button className="header-button" onClick={() => openAuth('login')} ref={authTriggerRef} type="button">Account</button>
              <button className="header-button" onClick={signOut} type="button">Sign out</button>
            </>
          ) : (
            <button className="header-button" onClick={() => openAuth('login')} ref={authTriggerRef} type="button">Sign in</button>
          )}
        </div>
      </header>

      {sessionNotice && <p className="session-notice">{sessionNotice}</p>}
      {authOpen && (
        <AuthPanel
          initialMode={authMode}
          onAuthenticated={handleAuthenticated}
          onClose={closeAuth}
        />
      )}

      <nav aria-label="Match centre" aria-orientation="horizontal" className="tabs" role="tablist">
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
          activeTab === 'Predict' ? (
            loading ? (
              <LoadingPanel />
            ) : error && !snapshot ? (
              <section className="panel error-panel" role="alert">
                <span className="error-icon" aria-hidden="true">!</span>
                <h2>Predictions are unavailable</h2>
                <p>{error}</p>
                <button className="button-primary" onClick={retry} type="button">Try again</button>
              </section>
            ) : snapshot ? (
              <PredictPanel
                matchId={matchId}
                onRequestAuth={() => openAuth('login')}
                session={session}
                target={predictionTarget(snapshot.state, balls)}
              />
            ) : null
          ) : activeTab === 'Ranks' ? (
            <RanksPanel matchId={matchId} updateKey={leaderboardVersion} />
          ) : activeTab === 'Chat' ? (
            <ChatPanel
              liveMessages={chatMessages}
              matchId={matchId}
              onRequestAuth={() => openAuth('login')}
              session={session}
            />
          ) : (
            <AskPanel matchId={matchId} onRequestAuth={() => openAuth('login')} session={session} />
          )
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
            <div className="live-primary">
              <section className="panel feed-panel" aria-label="Ball-by-ball feed">
                <div className="panel-heading">
                  <h2>Ball by ball</h2>
                  <span className="feed-count">{balls.length} {balls.length === 1 ? 'ball' : 'balls'}</span>
                </div>
                {error && <p className="inline-error" role="alert">{error}</p>}
                <BallFeed balls={balls} />
              </section>
              <InningsSummary summaries={summaries} />
            </div>
            <aside className="live-sidebar" aria-label="Live match details">
              <MatchDetails state={snapshot.state} />
              <OverStrip balls={balls} state={snapshot.state} />
              <div className="live-prediction">
                <PredictPanel
                  compactTarget
                  matchId={matchId}
                  onRequestAuth={() => openAuth('login')}
                  session={session}
                  target={predictionTarget(snapshot.state, balls)}
                />
              </div>
            </aside>
          </div>
        ) : null}
      </main>

      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
      <footer className="site-footer">Live cricket, one ball at a time.</footer>
    </div>
  );
}
