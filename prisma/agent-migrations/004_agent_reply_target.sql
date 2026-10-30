-- The gateway signs the external message identifier and binds it to this event.
ALTER TABLE agent_event ADD COLUMN reply_target text
  CHECK (reply_target IS NULL OR length(reply_target) BETWEEN 1 AND 300);
