CREATE TABLE IF NOT EXISTS nexora_private_rooms (
  id VARCHAR(64) PRIMARY KEY,
  invite_code VARCHAR(10) NOT NULL UNIQUE,
  name VARCHAR(32) NOT NULL,
  max_players SMALLINT NOT NULL,
  host_account_id UUID NOT NULL REFERENCES nexora_accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT nexora_private_rooms_capacity CHECK (max_players BETWEEN 2 AND 12),
  CONSTRAINT nexora_private_rooms_code_format CHECK (invite_code ~ '^[A-Z2-9]{6,10}$')
);

CREATE INDEX IF NOT EXISTS nexora_private_rooms_created_at_idx
  ON nexora_private_rooms (created_at ASC);

CREATE TABLE IF NOT EXISTS nexora_private_room_members (
  account_id UUID PRIMARY KEY REFERENCES nexora_accounts(id) ON DELETE CASCADE,
  room_id VARCHAR(64) NOT NULL REFERENCES nexora_private_rooms(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS nexora_private_room_members_room_id_idx
  ON nexora_private_room_members (room_id);
