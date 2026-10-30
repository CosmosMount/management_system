CREATE TABLE agent_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  version integer NOT NULL DEFAULT 0,
  epoch integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT false,
  active_profile_id uuid,
  active_model text,
  profiles jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO agent_settings (id) VALUES (1);
ALTER TABLE agent_event ADD COLUMN config_epoch integer NOT NULL DEFAULT 0;
