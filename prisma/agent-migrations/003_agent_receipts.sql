-- Keep existing final replies and their event foreign key; receipts share the outbox.
ALTER TABLE agent_reply ADD COLUMN kind text NOT NULL DEFAULT 'FINAL'
  CHECK (kind IN ('RECEIPT', 'FINAL'));
ALTER TABLE agent_reply DROP CONSTRAINT agent_reply_pkey;
ALTER TABLE agent_reply ADD PRIMARY KEY (id, kind);
