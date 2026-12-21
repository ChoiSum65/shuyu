CREATE TABLE wechat_identity (
  id bigserial PRIMARY KEY,
  app_id text NOT NULL,
  open_id text NOT NULL,
  reader_id bigint NOT NULL REFERENCES reader(id),
  bound_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, open_id),
  UNIQUE (app_id, reader_id)
);

CREATE TABLE mp_session (
  token_hash char(64) PRIMARY KEY,
  reader_id bigint NOT NULL REFERENCES reader(id),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX mp_session_reader_idx ON mp_session(reader_id);
CREATE INDEX mp_session_expires_idx ON mp_session(expires_at);

CREATE TABLE mp_binding_ticket (
  ticket_hash char(64) PRIMARY KEY,
  app_id text NOT NULL,
  open_id text NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX mp_binding_ticket_expires_idx ON mp_binding_ticket(expires_at);
