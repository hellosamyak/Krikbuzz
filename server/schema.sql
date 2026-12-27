CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  team_a text NOT NULL,
  team_b text NOT NULL,
  status text NOT NULL,
  source text NOT NULL DEFAULT 'demo',
  last_seq bigint NOT NULL DEFAULT 0,
  state jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE matches ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'demo';

CREATE TABLE IF NOT EXISTS balls (
  match_id text NOT NULL REFERENCES matches(id),
  seq bigint NOT NULL,
  innings integer NOT NULL,
  over_no integer NOT NULL,
  ball_no integer NOT NULL,
  data jsonb NOT NULL,
  commentary text,
  commentary_source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS balls_match_innings_idx ON balls (match_id, innings);

CREATE TABLE IF NOT EXISTS commentary_cache (
  cache_key text PRIMARY KEY,
  line text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id text NOT NULL,
  innings integer NOT NULL,
  highlights jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('template', 'ai')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, innings)
);

CREATE TABLE IF NOT EXISTS predictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches(id),
  user_id uuid NOT NULL REFERENCES users(id),
  innings integer NOT NULL,
  over_no integer NOT NULL,
  bucket text NOT NULL,
  points integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, user_id, innings, over_no)
);

CREATE TABLE IF NOT EXISTS chat (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches(id),
  user_id uuid NOT NULL REFERENCES users(id),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO matches (id, title, team_a, team_b, status, source, last_seq, state)
VALUES ('demo', 'Krikbuzz Live Demo', 'Northern Falcons', 'Coastal Titans', 'live', 'demo', 0, '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;
