import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useVoiceInput } from './useVoiceInput';

export interface FanUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface FanSession {
  token: string;
  user: FanUser;
}

export type AuthMode = 'login' | 'signup';
export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface ChatMessage {
  id: string;
  name: string;
  text: string;
  at: string;
}

interface PredictionTarget {
  innings: number;
  over: number;
}

interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number;
}

const sessionKey = 'krikbuzz-fan-session';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFanUser(value: unknown): value is FanUser {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.email === 'string'
    && typeof value.name === 'string'
    && (value.role === 'fan' || value.role === 'admin');
}

function isFanSession(value: unknown): value is FanSession {
  return isRecord(value) && typeof value.token === 'string' && isFanUser(value.user);
}

export function restoreFanSession(): FanSession | null {
  try {
    const value = sessionStorage.getItem(sessionKey);
    if (!value) return null;
    const session: unknown = JSON.parse(value);
    if (isFanSession(session)) return session;
    sessionStorage.removeItem(sessionKey);
  } catch {
    return null;
  }
  return null;
}

export function persistFanSession(session: FanSession): string | null {
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify(session));
    return null;
  } catch {
    return 'You are signed in for this page, but the session could not be saved for refresh.';
  }
}

export function clearFanSession(): string | null {
  try {
    sessionStorage.removeItem(sessionKey);
    return null;
  } catch {
    return 'Could not clear the saved session from this browser.';
  }
}

async function apiRequest(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<unknown> {
  const { token, ...requestOptions } = options;
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(path, { ...requestOptions, headers });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error('Could not reach the server. Check your connection and try again.');
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const detail = isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string'
      ? body.error.message
      : '';
    const statusMessage: Record<number, string> = {
      401: 'Authentication failed. Check your credentials or sign in again.',
      409: 'The match changed or this action was already submitted.',
      422: 'Your request was not accepted.',
      429: 'Too many requests. Wait a moment before trying again.',
    };
    const message = statusMessage[response.status]
      ?? detail
      ?? `Request failed (${response.status}).`;
    throw new Error(detail && detail !== message ? `${message} ${detail}` : message);
  }
  if (body === null) throw new Error('The server returned an invalid response.');
  return body;
}

function requireRecord(value: unknown, message: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(message);
  return value;
}

function apiErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.';
}

export function AuthPanel({
  initialMode,
  onClose,
  onAuthenticated,
}: {
  initialMode: AuthMode;
  onClose: () => void;
  onAuthenticated: (session: FanSession) => void;
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMode(initialMode);
    setError('');
    emailRef.current?.focus();
  }, [initialMode]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const payload: Record<string, string> = {
      email: String(form.get('email') ?? '').trim(),
      password: String(form.get('password') ?? ''),
    };
    if (mode === 'signup') payload.name = String(form.get('name') ?? '').trim();

    try {
      const response = requireRecord(
        await apiRequest(`/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
        'The sign-in response was incomplete.',
      );
      if (typeof response.token !== 'string' || !isFanUser(response.user)) {
        throw new Error('The sign-in response was incomplete.');
      }
      onAuthenticated({ token: response.token, user: response.user });
    } catch (requestError) {
      setError(apiErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel auth-panel" aria-labelledby="auth-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">YOUR FAN ACCOUNT</p>
          <h2 id="auth-title">{mode === 'signup' ? 'Create an account' : 'Welcome back'}</h2>
        </div>
        <button className="button-secondary" onClick={onClose} type="button">Close</button>
      </div>
      <div aria-label="Account action" className="auth-mode-switch" role="group">
        <button
          aria-pressed={mode === 'login'}
          className={mode === 'login' ? 'mode-button selected' : 'mode-button'}
          onClick={() => { setMode('login'); setError(''); }}
          type="button"
        >
          Sign in
        </button>
        <button
          aria-pressed={mode === 'signup'}
          className={mode === 'signup' ? 'mode-button selected' : 'mode-button'}
          onClick={() => { setMode('signup'); setError(''); }}
          type="button"
        >
          Sign up
        </button>
      </div>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        {mode === 'signup' && (
          <label className="field-label">
            Display name
            <input autoComplete="name" maxLength={80} name="name" required />
          </label>
        )}
        <label className="field-label">
          Email
          <input
            autoComplete="email"
            maxLength={254}
            name="email"
            ref={emailRef}
            required
            type="email"
          />
        </label>
        <label className="field-label">
          Password
          <input
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            maxLength={128}
            minLength={mode === 'signup' ? 8 : undefined}
            name="password"
            required
            type="password"
          />
        </label>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <button className="button-primary" disabled={busy} type="submit">
          {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
      </form>
      <p className="panel-note">Your account lets you predict, chat and ask match questions.</p>
    </section>
  );
}

export function PredictPanel({
  matchId,
  session,
  target,
  onRequestAuth,
  compactTarget = false,
}: {
  matchId: string;
  session: FanSession | null;
  target: PredictionTarget | null;
  onRequestAuth: () => void;
  compactTarget?: boolean;
}) {
  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState('');
  const targetKey = `${matchId}:${target ? `${target.innings}:${target.over}` : ''}`;

  useEffect(() => {
    setBucket('6-10');
    setError('');
    setSubmitted('');
  }, [targetKey]);

  async function savePrediction() {
    if (!session || !target) return;
    setBusy(true);
    setError('');
    try {
      const result = requireRecord(
        await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
          method: 'POST',
          token: session.token,
          body: JSON.stringify({ ...target, bucket }),
        }),
        'The prediction response was incomplete.',
      );
      const prediction = requireRecord(result.prediction, 'The prediction response was incomplete.');
      if (prediction.bucket !== bucket) throw new Error('The server returned an unexpected prediction.');
      setSubmitted(`Your ${bucket} runs prediction is in for innings ${target.innings}, over ${target.over}.`);
    } catch (requestError) {
      setError(apiErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await savePrediction();
  }

  return (
    <section className="panel fan-panel" aria-labelledby="predict-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">CALL THE OVER</p>
          <h2 id="predict-title">Predict</h2>
        </div>
        <span className="panel-tag">Earn up to 10 pts</span>
      </div>
      {!target ? (
        <p className="empty-state">A prediction window will appear when match data is available.</p>
      ) : (
        <>
          <p className="prediction-target">
            {compactTarget ? `Runs in over ${target.over}?` : `Runs in innings ${target.innings}, over ${target.over}?`}
          </p>
          {!session ? (
            <div className="auth-prompt">
              <p className="empty-state">Sign in to submit a prediction. Guests can follow the live match.</p>
              <button className="button-primary" onClick={onRequestAuth} type="button">Sign in to predict</button>
            </div>
          ) : (
            <form aria-busy={busy} className="form-stack" onSubmit={(event) => void submit(event)}>
              <fieldset className="bucket-options" disabled={busy || Boolean(submitted)}>
                <legend className="field-label">Total runs from the over</legend>
                {(['0-5', '6-10', '11+'] as const).map((option) => (
                  <label className="bucket-option" key={option}>
                    <input
                      checked={bucket === option}
                      name="bucket"
                      onChange={() => setBucket(option)}
                      type="radio"
                      value={option}
                    />
                    <span>{option} runs</span>
                    <span className="bucket-points">{option === bucket ? 'Selected' : ''}</span>
                  </label>
                ))}
              </fieldset>
              {error && (
                <div className="panel-state">
                  <p className="inline-error" role="alert">{error}</p>
                  <button className="button-secondary" disabled={busy} onClick={() => void savePrediction()} type="button">
                    Try again
                  </button>
                </div>
              )}
              {submitted && <p className="success-message">{submitted}</p>}
              {!submitted && (
                <button className="button-primary" disabled={busy} type="submit">
                  {busy ? 'Submitting…' : 'Lock in prediction'}
                </button>
              )}
              {busy && (
                <div aria-label="Submitting prediction" className="answer-loading">
                  <span className="skeleton skeleton-row" />
                  <span className="sr-only">Submitting your prediction.</span>
                </div>
              )}
            </form>
          )}
        </>
      )}
    </section>
  );
}

function isLeaderboard(value: unknown): value is LeaderboardEntry[] {
  return Array.isArray(value) && value.every((entry) => (
    isRecord(entry)
      && typeof entry.rank === 'number'
      && typeof entry.userId === 'string'
      && typeof entry.name === 'string'
      && typeof entry.points === 'number'
      && typeof entry.correct === 'number'
  ));
}

export function RanksPanel({ matchId, updateKey }: { matchId: string; updateKey: number }) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void apiRequest(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, { signal: controller.signal })
      .then((result) => {
        const response = requireRecord(result, 'The leaderboard response was incomplete.');
        if (!isLeaderboard(response.leaderboard)) {
          throw new Error('The leaderboard response was incomplete.');
        }
        setEntries(response.leaderboard);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [matchId, retryVersion, updateKey]);

  return (
    <section className="panel fan-panel" aria-labelledby="ranks-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">MATCH LEADERBOARD</p>
          <h2 id="ranks-title">Ranks</h2>
        </div>
        <button
          className="button-secondary"
          disabled={loading}
          onClick={() => setRetryVersion((version) => version + 1)}
          type="button"
        >
          Refresh
        </button>
      </div>
      {loading ? (
        <div aria-busy="true" aria-label="Loading leaderboard" className="loading-panel" role="group">
          <span className="sr-only">Loading the leaderboard.</span>
          <span className="skeleton skeleton-row" />
          <span className="skeleton skeleton-row" />
          <span className="skeleton skeleton-row" />
        </div>
      ) : error ? (
        <div className="panel-state">
          <p className="inline-error" role="alert">{error}</p>
          <button className="button-primary" onClick={() => setRetryVersion((version) => version + 1)} type="button">
            Try again
          </button>
        </div>
      ) : entries.length === 0 ? (
        <p className="empty-state">No predictions have been scored yet. Be first to climb the table.</p>
      ) : (
        <div className="table-scroll">
          <table className="leaderboard">
            <caption className="sr-only">Match prediction leaderboard</caption>
            <thead>
              <tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Points</th><th scope="col">Exact</th></tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.userId}>
                  <td>{entry.rank}</td>
                  <th scope="row">{entry.name}</th>
                  <td>{entry.points}</td>
                  <td>{entry.correct}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function isChatMessage(value: unknown): value is ChatMessage {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.text === 'string'
    && typeof value.at === 'string';
}

function mergeChats(history: ChatMessage[], live: ChatMessage[]): ChatMessage[] {
  const unique = new Map<string, ChatMessage>();
  for (const message of [...history, ...live]) unique.set(message.id, message);
  return [...unique.values()]
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-50);
}

export function ChatPanel({
  matchId,
  session,
  liveMessages,
  onRequestAuth,
}: {
  matchId: string;
  session: FanSession | null;
  liveMessages: ChatMessage[];
  onRequestAuth: () => void;
}) {
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [sendError, setSendError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setHistoryError('');
    setHistory([]);
    setSendError('');
    setDraft('');
    void apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, { signal: controller.signal })
      .then((result) => {
        const response = requireRecord(result, 'The chat response was incomplete.');
        if (!Array.isArray(response.chats) || !response.chats.every(isChatMessage)) {
          throw new Error('The chat response was incomplete.');
        }
        setHistory(response.chats);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) setHistoryError(apiErrorMessage(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [matchId, retryVersion]);

  const messages = mergeChats(history, liveMessages);

  async function sendDraft() {
    if (!session) return;
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setSendError('');
    try {
      const result = requireRecord(
        await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
          method: 'POST',
          token: session.token,
          body: JSON.stringify({ text }),
        }),
        'The chat response was incomplete.',
      );
      const message = result.chat;
      if (!isChatMessage(message)) throw new Error('The chat response was incomplete.');
      setHistory((current) => mergeChats(current, [message]));
      setDraft((current) => current === text ? '' : current);
    } catch (requestError) {
      setSendError(apiErrorMessage(requestError));
    } finally {
      setSending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await sendDraft();
  }

  return (
    <section className="panel fan-panel" aria-labelledby="chat-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">FAN CONVERSATION</p>
          <h2 id="chat-title">Chat</h2>
        </div>
        <button
          className="button-secondary"
          disabled={loading}
          onClick={() => setRetryVersion((version) => version + 1)}
          type="button"
        >
          Refresh
        </button>
      </div>
      {loading && (
        <div aria-busy="true" aria-label="Loading chat" className="loading-panel" role="group">
          <span className="sr-only">Loading match chat.</span>
          <span className="skeleton skeleton-row" />
          <span className="skeleton skeleton-row" />
        </div>
      )}
      {historyError && (
        <div className="panel-state">
          <p className="inline-error" role="alert">{historyError}</p>
          <button className="button-secondary" onClick={() => setRetryVersion((version) => version + 1)} type="button">
            Retry history
          </button>
        </div>
      )}
      {!loading && !historyError && messages.length === 0 && (
        <p className="empty-state chat-empty">No messages yet. Start the match conversation.</p>
      )}
      {messages.length > 0 && (
        <ol aria-label="Recent match chat" className="chat-list">
          {messages.map((message) => (
            <li className="chat-message" key={message.id}>
              <div className="chat-message-heading">
                <strong>{message.name}</strong>
                <time dateTime={message.at}>{new Date(message.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
              </div>
              <p>{message.text}</p>
            </li>
          ))}
        </ol>
      )}
      {!session ? (
        <div className="auth-prompt chat-auth-prompt">
          <p className="panel-note">Guests can read the chat. Sign in to post a message.</p>
          <button className="button-primary" onClick={onRequestAuth} type="button">Sign in to chat</button>
        </div>
      ) : (
        <form aria-busy={sending} className="chat-form" onSubmit={(event) => void submit(event)}>
          <label className="field-label" htmlFor="chat-draft">Your message</label>
          <textarea
            id="chat-draft"
            maxLength={280}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Keep it friendly…"
            value={draft}
          />
          <div className="form-footer">
            <span className="character-count">{draft.length}/280</span>
            <button className="button-primary" disabled={sending || !draft.trim()} type="submit">
              {sending ? 'Sending…' : 'Send message'}
            </button>
          </div>
          {sendError && (
            <div className="panel-state">
              <p className="inline-error" role="alert">{sendError}</p>
              <button className="button-secondary" disabled={sending} onClick={() => void sendDraft()} type="button">
                Retry message
              </button>
            </div>
          )}
          {sending && (
            <div aria-label="Sending chat message" className="answer-loading">
              <span className="skeleton skeleton-row" />
              <span className="sr-only">Sending your message.</span>
            </div>
          )}
        </form>
      )}
    </section>
  );
}

export function VoiceButton({
  listening,
  onToggle,
}: {
  listening: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="voice-control">
      <button
        aria-label={listening ? 'Stop listening' : 'Speak your question'}
        aria-pressed={listening}
        className={listening ? 'button-voice is-listening' : 'button-voice'}
        onClick={onToggle}
        type="button"
      >
        <svg aria-hidden="true" focusable="false" height="18" viewBox="0 0 24 24" width="18">
          <path
            d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0M12 16v4m-3 0h6"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </svg>
        <span>{listening ? 'Listening…' : 'Use microphone'}</span>
      </button>
      {listening && (
        <span className="voice-status" role="status">
          Listening… review the transcript, then submit your question.
        </span>
      )}
    </div>
  );
}

export function AskPanel({
  matchId = 'demo',
  session,
  onRequestAuth,
}: {
  session: FanSession | null;
  matchId?: string;
  onRequestAuth: () => void;
}) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const voice = useVoiceInput(setQuestion);

  useEffect(() => {
    setQuestion('');
    setAnswer('');
    setError('');
  }, [matchId]);

  async function requestAnswer() {
    if (!session || !question.trim()) return;
    setBusy(true);
    setError('');
    setAnswer('');
    try {
      const result = requireRecord(
        await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
          method: 'POST',
          token: session.token,
          body: JSON.stringify({ question: question.trim() }),
        }),
        'The answer response was incomplete.',
      );
      if (typeof result.answer !== 'string') throw new Error('The answer response was incomplete.');
      setAnswer(result.answer);
    } catch (requestError) {
      setError(apiErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await requestAnswer();
  }

  return (
    <section className="panel fan-panel" aria-labelledby="ask-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">MATCH KNOWLEDGE</p>
          <h2 id="ask-title">Ask</h2>
        </div>
      </div>
      <p className="panel-note">Answers are based on this match’s recorded ball-by-ball data.</p>
      {!session ? (
        <div className="auth-prompt">
          <p className="empty-state">Sign in to ask a question about the match.</p>
          <button className="button-primary" onClick={onRequestAuth} type="button">Sign in to ask</button>
        </div>
      ) : (
        <form aria-busy={busy} className="form-stack ask-form" onSubmit={(event) => void ask(event)}>
          <label className="field-label" htmlFor="match-question">Your question</label>
          <textarea
            id="match-question"
            maxLength={200}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="For example, who has scored the most runs?"
            required
            value={question}
          />
          {voice.supported && <VoiceButton listening={voice.listening} onToggle={voice.toggle} />}
          {voice.supported && voice.error && (
            <p className="inline-error" role="alert">{voice.error}</p>
          )}
          <div className="form-footer">
            <span className="character-count">{question.length}/200</span>
            <button className="button-primary" disabled={busy || !question.trim()} type="submit">
              {busy ? 'Checking match data…' : 'Ask question'}
            </button>
          </div>
          {error && (
            <div className="panel-state">
              <p className="inline-error" role="alert">{error}</p>
              <button className="button-secondary" disabled={busy} onClick={() => void requestAnswer()} type="button">
                Try again
              </button>
            </div>
          )}
          {busy && (
            <div aria-label="Preparing answer" className="answer-loading">
              <span className="skeleton skeleton-row" />
              <span className="sr-only">Checking the match data for an answer.</span>
            </div>
          )}
          {!busy && !error && !answer && (
            <p className="empty-state">Ask about the score, a player’s figures, the last over or the current run rate.</p>
          )}
          {answer && (
            <div className="answer-card">
              <p className="eyebrow">MATCH ANSWER</p>
              <p>{answer}</p>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
