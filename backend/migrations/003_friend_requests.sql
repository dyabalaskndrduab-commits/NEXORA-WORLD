CREATE TABLE IF NOT EXISTS nexora_friend_requests (
  id UUID PRIMARY KEY,
  requester_id UUID NOT NULL REFERENCES nexora_accounts(id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES nexora_accounts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ,
  CHECK (requester_id <> addressee_id)
);

-- A pair can have one pending or accepted relationship, regardless of direction.
CREATE UNIQUE INDEX IF NOT EXISTS nexora_friend_pair_active_uq
  ON nexora_friend_requests (
    LEAST(requester_id, addressee_id),
    GREATEST(requester_id, addressee_id)
  )
  WHERE status IN ('pending', 'accepted');

CREATE INDEX IF NOT EXISTS nexora_friend_inbox_idx
  ON nexora_friend_requests (addressee_id, created_at DESC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS nexora_friend_outbox_idx
  ON nexora_friend_requests (requester_id, created_at DESC)
  WHERE status = 'pending';
