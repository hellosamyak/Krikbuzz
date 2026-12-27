import { useCallback, useEffect, useReducer, useRef } from 'react';
import { apply } from '@krikbuzz/shared';
import type { BallData, MatchState } from '@krikbuzz/shared';
import type { ChatMessage } from './FanPanels';

export interface InningsSummaryData {
  type: 'innings_summary';
  innings: number;
  highlights: string[];
  source: 'template' | 'ai';
}

interface MatchSnapshot {
  match: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    status: string;
  };
  state: MatchState;
  lastSeq: number;
  recentBalls: BallData[];
  summaries?: InningsSummaryData[];
}

type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

interface MatchSocketState {
  snapshot: MatchSnapshot | null;
  balls: BallData[];
  loading: boolean;
  error: string | null;
  connection: ConnectionStatus;
  announcement: string;
  lastSeq: number;
  chatMessages: ChatMessage[];
  leaderboardVersion: number;
  summaries: InningsSummaryData[];
}

type Action =
  | { type: 'reset' }
  | { type: 'snapshot'; snapshot: MatchSnapshot }
  | { type: 'ball'; ball: BallData }
  | { type: 'commentary'; ballSeq: number; text: string }
  | { type: 'summary'; summary: InningsSummaryData }
  | { type: 'connection'; connection: ConnectionStatus }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard' }
  | { type: 'error'; error: string }
  | { type: 'clear-error' };

export function advanceMatchState(state: MatchState, ball: BallData): MatchState {
  if (state.status !== 'live' || ball.innings !== state.innings) return state;
  return apply(state, {
    runs: ball.runs,
    extraType: ball.extraType,
    wicket: ball.wicket,
    legal: ball.legal,
    bowler: ball.bowler,
  });
}

const initialState: MatchSocketState = {
  snapshot: null,
  balls: [],
  loading: true,
  error: null,
  connection: 'connecting',
  announcement: '',
  lastSeq: 0,
  chatMessages: [],
  leaderboardVersion: 0,
  summaries: [],
};

function announce(ball: BallData): string {
  const moments: string[] = [];
  if (ball.wicket) moments.push(`Wicket, ${ball.wicket.player} out`);
  else if (ball.runs.bat === 4) moments.push('Four');
  else if (ball.runs.bat === 6) moments.push('Six');
  if (ball.legal && ball.ball === 6) moments.push('end of over');
  return moments.length ? `${moments.join(', ')}. Ball ${ball.seq}.` : '';
}

function reducer(state: MatchSocketState, action: Action): MatchSocketState {
  switch (action.type) {
    case 'reset':
      return initialState;
    case 'snapshot':
      return {
        ...state,
        snapshot: action.snapshot,
        balls: action.snapshot.recentBalls.slice(-200),
        lastSeq: action.snapshot.lastSeq,
        loading: false,
        error: null,
        summaries: [...(action.snapshot.summaries ?? [])].sort((a, b) => a.innings - b.innings),
      };
    case 'ball': {
      if (action.ball.seq <= state.lastSeq) return state;
      const matchState = state.snapshot && action.ball.seq === state.lastSeq + 1
        ? advanceMatchState(state.snapshot.state, action.ball)
        : undefined;
      return {
        ...state,
        ...(state.snapshot && matchState
          ? { snapshot: { ...state.snapshot, state: matchState } }
          : {}),
        balls: [...state.balls, action.ball].slice(-200),
        lastSeq: action.ball.seq,
        announcement: announce(action.ball) || state.announcement,
      };
    }
    case 'commentary':
      return {
        ...state,
        balls: state.balls.map((ball) => (
          ball.seq === action.ballSeq ? { ...ball, commentary: action.text } : ball
        )),
      };
    case 'summary': {
      const summaries = [...state.summaries.filter((s) => s.innings !== action.summary.innings), action.summary]
        .sort((a, b) => a.innings - b.innings);
      return { ...state, summaries };
    }
    case 'connection':
      return { ...state, connection: action.connection };
    case 'chat': {
      if (state.chatMessages.some((message) => message.id === action.message.id)) return state;
      return { ...state, chatMessages: [...state.chatMessages, action.message].slice(-50) };
    }
    case 'leaderboard':
      return { ...state, leaderboardVersion: state.leaderboardVersion + 1 };
    case 'error':
      return { ...state, error: action.error, loading: false };
    case 'clear-error':
      return { ...state, error: null };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isChatMessage(value: unknown): value is ChatMessage {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.text === 'string'
    && typeof value.at === 'string';
}

function isInningsSummary(value: unknown): value is InningsSummaryData {
  return isRecord(value)
    && value.type === 'innings_summary'
    && isNumber(value.innings)
    && Array.isArray(value.highlights)
    && value.highlights.every((line) => typeof line === 'string')
    && (value.source === 'template' || value.source === 'ai');
}

function isBallData(value: unknown): value is BallData {
  if (!isRecord(value) || value.type !== 'ball') return false;
  if (!isNumber(value.seq) || !isNumber(value.innings) || !isNumber(value.over) || !isNumber(value.ball)) return false;
  if (typeof value.matchId !== 'string' || typeof value.batter !== 'string'
    || typeof value.nonStriker !== 'string' || typeof value.bowler !== 'string'
    || typeof value.legal !== 'boolean' || typeof value.commentary !== 'string') return false;
  if (!isRecord(value.runs) || !isNumber(value.runs.bat) || !isNumber(value.runs.extras)) return false;
  if (!isRecord(value.score) || !isNumber(value.score.runs) || !isNumber(value.score.wickets)
    || typeof value.score.overs !== 'string' || !isNumber(value.score.runRate)
    || (value.score.target !== null && !isNumber(value.score.target))) return false;
  if (value.wicket !== null && (!isRecord(value.wicket)
    || typeof value.wicket.kind !== 'string' || typeof value.wicket.player !== 'string')) return false;
  return true;
}

function isMatchState(value: unknown): value is MatchState {
  return isRecord(value)
    && typeof value.matchId === 'string'
    && isNumber(value.innings)
    && typeof value.status === 'string'
    && isNumber(value.runs)
    && isNumber(value.wickets)
    && isNumber(value.legalBalls)
    && (value.target === null || isNumber(value.target))
    && typeof value.striker === 'string'
    && typeof value.nonStriker === 'string'
    && typeof value.bowler === 'string'
    && typeof value.battingTeam === 'string'
    && typeof value.bowlingTeam === 'string';
}

function isSnapshot(value: unknown): value is MatchSnapshot {
  return isRecord(value)
    && isNumber(value.lastSeq)
    && Array.isArray(value.recentBalls)
    && value.recentBalls.every(isBallData)
    && isRecord(value.match)
    && typeof value.match.id === 'string'
    && typeof value.match.title === 'string'
    && typeof value.match.teamA === 'string'
    && typeof value.match.teamB === 'string'
    && typeof value.match.status === 'string'
    && isMatchState(value.state);
}

async function readSnapshot(matchId: string, signal: AbortSignal): Promise<MatchSnapshot> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}`, { signal });
  if (!response.ok) {
    let serverMessage = '';
    try {
      const body: unknown = await response.json();
      if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') {
        serverMessage = ` ${body.error.message}`;
      }
    } catch {
      serverMessage = '';
    }

    const statusMessage: Record<number, string> = {
      401: 'Your session has expired or sign-in is required.',
      409: 'The match changed while this request was being processed.',
      422: 'The match request was not valid.',
      429: 'Too many requests. Please wait and try again.',
    };
    const message = statusMessage[response.status] ?? `Match request failed (${response.status}).`;
    throw new Error(`${message}${serverMessage}`);
  }

  const body: unknown = await response.json();
  if (!isSnapshot(body)) throw new Error('The match response was incomplete or invalid.');
  return body;
}

function socketUrl(matchId: string, since: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = new URLSearchParams({ matchId, since: String(since) });
  return `${protocol}//${window.location.host}/ws?${query.toString()}`;
}

function retryDelay(attempt: number): number {
  const base = Math.min(500 * (2 ** attempt), 8000);
  return Math.min(8000, Math.max(500, Math.round(base * (0.75 + Math.random() * 0.5))));
}

export function useMatchSocket(matchId: string) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [retryVersion, setRetryVersion] = useReducer((version: number) => version + 1, 0);
  const lastSeqRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let snapshotReady = false;
    let attempts = 0;
    let reconnectTimer: number | undefined;
    let socket: WebSocket | null = null;
    lastSeqRef.current = 0;
    dispatch({ type: 'reset' });

    function connect() {
      if (!active || !snapshotReady) return;
      if (navigator.onLine === false) {
        dispatch({ type: 'connection', connection: 'offline' });
        return;
      }
      if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) {
        if (socket.readyState === WebSocket.OPEN) {
          dispatch({ type: 'connection', connection: 'connected' });
        }
        return;
      }

      dispatch({
        type: 'connection',
        connection: attempts === 0 ? 'connecting' : 'reconnecting',
      });

      try {
        socket = new WebSocket(socketUrl(matchId, lastSeqRef.current));
      } catch {
        dispatch({ type: 'error', error: 'Could not open the live connection. Please retry.' });
        scheduleReconnect();
        return;
      }
      const currentSocket = socket;

      currentSocket.onmessage = (event) => {
        let message: unknown;
        try {
          message = JSON.parse(String(event.data)) as unknown;
        } catch {
          dispatch({ type: 'error', error: 'A live update could not be read. Reconnecting…' });
          currentSocket.close();
          return;
        }
        if (!isRecord(message) || typeof message.type !== 'string') return;

        if (isBallData(message)) {
          if (message.seq <= lastSeqRef.current) return;
          lastSeqRef.current = message.seq;
          dispatch({ type: 'ball', ball: message });
        } else if (message.type === 'commentary'
          && isNumber(message.ballSeq) && typeof message.text === 'string') {
          dispatch({ type: 'commentary', ballSeq: message.ballSeq, text: message.text });
        } else if (message.type === 'innings_summary' && isInningsSummary(message)) {
          dispatch({ type: 'summary', summary: message });
        } else if (message.type === 'chat' && isChatMessage(message)) {
          dispatch({ type: 'chat', message });
        } else if (message.type === 'leaderboard') {
          dispatch({ type: 'leaderboard' });
        } else if (message.type === 'synced' && isNumber(message.lastSeq)) {
          lastSeqRef.current = Math.max(lastSeqRef.current, message.lastSeq);
          attempts = 0;
          dispatch({ type: 'clear-error' });
          dispatch({ type: 'connection', connection: 'connected' });
        }
      };

      currentSocket.onclose = () => {
        if (socket === currentSocket) socket = null;
        if (!active) return;
        if (navigator.onLine === false) {
          dispatch({ type: 'connection', connection: 'offline' });
          return;
        }
        dispatch({ type: 'connection', connection: 'reconnecting' });
        scheduleReconnect();
      };
      currentSocket.onerror = () => currentSocket.close();
    }

    function scheduleReconnect() {
      if (!active || navigator.onLine === false || reconnectTimer !== undefined) return;
      const delay = retryDelay(attempts);
      attempts += 1;
      dispatch({ type: 'connection', connection: 'reconnecting' });
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        connect();
      }, delay);
    }

    function handleOnline() {
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      connect();
    }

    function handleOffline() {
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      dispatch({ type: 'connection', connection: 'offline' });
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') connect();
    }

    async function start() {
      try {
        const snapshot = await readSnapshot(matchId, controller.signal);
        if (!active) return;
        lastSeqRef.current = snapshot.lastSeq;
        snapshotReady = true;
        dispatch({ type: 'snapshot', snapshot });
        connect();
      } catch (error) {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        const message = error instanceof Error
          ? error.message
          : 'Unable to load this match. Check your connection and try again.';
        dispatch({ type: 'error', error: message });
      }
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    void start();

    return () => {
      active = false;
      controller.abort();
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      socket?.close();
    };
  }, [matchId, retryVersion]);

  const retry = useCallback(() => setRetryVersion(), []);
  return { ...state, retry };
}
