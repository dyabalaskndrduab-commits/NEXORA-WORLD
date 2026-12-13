CREATE TABLE IF NOT EXISTS nexora_player_profiles (
  account_id UUID PRIMARY KEY REFERENCES nexora_accounts(id) ON DELETE CASCADE,
  display_name VARCHAR(24) NOT NULL,
  bio VARCHAR(160) NOT NULL DEFAULT '',
  avatar_key VARCHAR(48),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT nexora_player_profiles_display_name_length CHECK (char_length(display_name) BETWEEN 2 AND 24),
  CONSTRAINT nexora_player_profiles_avatar_key_format CHECK (avatar_key IS NULL OR avatar_key ~ '^[A-Za-z0-9_-]{1,48}$')
);
CREATE INDEX IF NOT EXISTS nexora_player_profiles_updated_at_idx
  ON nexora_player_profiles (updated_at DESC);
