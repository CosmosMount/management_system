CREATE TABLE agent_event (
  id uuid PRIMARY KEY,
  app_id text NOT NULL,
  message_id text NOT NULL,
  account_id uuid NOT NULL,
  conversation_key text NOT NULL,
  proof text NOT NULL,
  input text NOT NULL,
  fingerprint text NOT NULL,
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED','RUNNING','COMPLETED','FAILED')),
  started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  answer text,
  sources jsonb NOT NULL DEFAULT '[]',
  UNIQUE (app_id, message_id)
);
CREATE INDEX agent_event_queue ON agent_event (state, created_at);
CREATE INDEX agent_event_history ON agent_event (conversation_key, created_at DESC);
CREATE TABLE agent_draft (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('TASK_PLAN','PROGRESS_SUMMARY','PROCUREMENT_REQUEST','REIMBURSEMENT_NOTE')),
  title text NOT NULL,
  body text NOT NULL,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  sources jsonb NOT NULL DEFAULT '[]',
  fingerprint text NOT NULL,
  discarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_draft_owner ON agent_draft (account_id, updated_at DESC);
CREATE TABLE agent_reply (
  id uuid PRIMARY KEY REFERENCES agent_event(id) ON DELETE CASCADE,
  text text NOT NULL,
  sources jsonb NOT NULL,
  fingerprint text NOT NULL,
  state text NOT NULL DEFAULT 'READY' CHECK (state IN ('READY','VALIDATING','SENDING','SENT','CANCELED','UNCERTAIN')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_reply_queue ON agent_reply (state, next_attempt_at);
CREATE TABLE agent_audit (
  id uuid PRIMARY KEY,
  account_id uuid,
  event_id uuid,
  action text NOT NULL,
  result text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_audit_retention ON agent_audit (created_at);
CREATE TABLE agent_control (id integer PRIMARY KEY CHECK (id=1), last_reply_at timestamptz NOT NULL);
INSERT INTO agent_control VALUES (1, to_timestamp(0));
