-- People who sign in to the console, and their sessions.
CREATE TABLE users (
  id text PRIMARY KEY,
  organisation_id text NOT NULL REFERENCES organisations (id),
  -- Stored lower-case; one account per email address.
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('operator', 'supervisor', 'admin')),
  -- scrypt$N$r$p$salt$hash; the plain password is never stored.
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz
);
CREATE INDEX users_organisation ON users (organisation_id);

CREATE TABLE sessions (
  -- SHA-256 of the session cookie value; the cookie itself is never stored.
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON sessions (user_id);

-- Access tokens are for machines (feeds, adapters, field devices) from now on.
-- People sign in; existing operator tokens stop working.
UPDATE access_tokens SET revoked_at = now()
 WHERE actor->>'kind' = 'operator' AND revoked_at IS NULL;
