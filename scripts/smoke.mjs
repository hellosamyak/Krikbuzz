import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';

const configuredBase = process.env.BASE_URL ?? process.argv[2];
if (!configuredBase) {
  throw new Error('Set BASE_URL or pass the server URL as the first argument');
}

const baseUrl = new URL(configuredBase);
baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, '');
const base = baseUrl.toString().replace(/\/$/, '');

async function request(path, { expected = 200, token, ...options } = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    signal: AbortSignal.timeout(15_000),
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`${options.method ?? 'GET'} ${path} returned non-JSON (${response.status})`);
  }
  if (!(Array.isArray(expected) ? expected.includes(response.status) : response.status === expected)) {
    throw new Error(`${options.method ?? 'GET'} ${path}: expected ${expected}, received ${response.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function checkWebSocket(matchId, since, baselineSeq) {
  const socketUrl = new URL('/ws', base);
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  socketUrl.searchParams.set('matchId', matchId);
  socketUrl.searchParams.set('since', String(since));

  const socket = new WebSocket(socketUrl);
  const messages = [];
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket resume timed out')), 15_000);
      socket.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.on('message', (raw) => {
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch (error) {
          clearTimeout(timer);
          reject(error);
          return;
        }
        messages.push(message);
        if (message.type === 'synced') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
  } finally {
    socket.close();
  }

  const replayed = messages.filter((message) => Number.isInteger(message.seq));
  assert(replayed.every((ball) => ball.seq > since), 'WebSocket replay included a ball at or before since');
  const replayedThroughBaseline = replayed
    .filter((ball) => ball.seq <= baselineSeq)
    .map((ball) => ball.seq);
  if (baselineSeq > since) {
    assert(
      replayedThroughBaseline.includes(since + 1)
        && replayedThroughBaseline.includes(baselineSeq),
      'WebSocket resume did not replay the expected sequence range',
    );
  }
  assert(messages.some((message) => message.type === 'synced'), 'WebSocket did not send synced');
}

try {
  assert((await request('/api/health')).status === 'ok', 'Health response is not ok');

  const suffix = randomUUID();
  const credentials = {
    email: `smoke-${suffix}@example.test`,
    password: `Smoke-${suffix}-Pass`,
    name: `Smoke ${suffix.slice(0, 8)}`,
  };
  const signup = await request('/api/auth/signup', {
    expected: 201,
    method: 'POST',
    body: JSON.stringify(credentials),
  });
  assert(signup.token && signup.user?.role === 'fan', 'Signup did not return a fan token');

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: credentials.email, password: credentials.password }),
  });
  assert(login.token && login.user?.id === signup.user.id, 'Login did not return the created user');

  const matches = await request('/api/matches');
  const matchId = matches.matches?.find((match) => match.id === 'demo')?.id;
  assert(matchId, 'Demo match is missing');
  const matchPath = `/api/matches/${encodeURIComponent(matchId)}`;
  const detail = await request(matchPath);
  assert(detail.match?.id === matchId, 'Match detail did not return the demo match');
  const baselineSeq = detail.lastSeq;
  assert(Number.isInteger(baselineSeq) && baselineSeq >= 0, 'Match detail returned an invalid lastSeq');

  const resumeSince = Math.max(0, baselineSeq - 1);
  const balls = await request(`${matchPath}/balls?since=${resumeSince}`);
  assert(Array.isArray(balls.balls), 'Balls endpoint did not return a balls array');
  assert(balls.balls.every((ball) => ball.seq > resumeSince), 'Balls endpoint returned a ball outside the since range');
  await checkWebSocket(matchId, resumeSince, baselineSeq);

  const token = signup.token;
  assert(Array.isArray((await request(`${matchPath}/leaderboard`)).leaderboard), 'Leaderboard endpoint returned an invalid shape');
  assert(Array.isArray((await request(`${matchPath}/chat`)).chats), 'Chat history endpoint returned an invalid shape');

  const chat = await request(`${matchPath}/chat`, {
    expected: 201,
    method: 'POST',
    token,
    body: JSON.stringify({ text: `Smoke check ${suffix}` }),
  });
  assert(chat.chat?.text === `Smoke check ${suffix}`, 'Chat submission was not returned');

  const ask = await request(`${matchPath}/ask`, {
    method: 'POST',
    token,
    body: JSON.stringify({ question: 'What is the score?' }),
  });
  assert(typeof ask.answer === 'string', 'Ask endpoint did not return an answer');

  const predictionTarget = detail.openPrediction;
  assert(
    Number.isInteger(predictionTarget?.innings) && Number.isInteger(predictionTarget?.over),
    'Match detail did not return an open prediction target',
  );
  let prediction;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await request(`${matchPath}/predictions`, {
      expected: [201, 409],
      method: 'POST',
      token,
      body: JSON.stringify({ ...predictionTarget, bucket: '0-5' }),
    });
    if (result.prediction) {
      prediction = result;
      break;
    }
    if (result.error?.code !== 'LOCKED' || attempt === 2) {
      throw new Error(`Prediction endpoint rejected the prediction: ${JSON.stringify(result)}`);
    }
    {
      const latest = await request(matchPath);
      predictionTarget.innings = latest.openPrediction.innings;
      predictionTarget.over = latest.openPrediction.over;
    }
  }
  assert(prediction?.prediction, 'Prediction endpoint did not accept a prediction');

  const simulatePath = `${matchPath}/simulate`;
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const admin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD,
      }),
    });
    assert(admin.user?.role === 'admin', 'Configured admin credentials did not authenticate an admin');
    const simulated = await request(simulatePath, {
      method: 'POST',
      token: admin.token,
      body: JSON.stringify({ balls: 1 }),
    });
    assert(simulated.balls?.length === 1, 'Admin simulation did not return one ball');
  } else {
    await request(simulatePath, {
      expected: 403,
      method: 'POST',
      token,
      body: JSON.stringify({ balls: 1 }),
    });
  }

  console.log('Smoke test passed: health, auth, matches, balls, predictions, leaderboard, chat, ask, simulate, and WebSocket resume.');
} catch (error) {
  console.error('Smoke test failed:', error);
  process.exitCode = 1;
}
