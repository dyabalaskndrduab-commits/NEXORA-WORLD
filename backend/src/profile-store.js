export class MemoryProfileStore {
  constructor(accountStore) {
    this.kind = "memory";
    this.accounts = accountStore.byUsername;
    this.profiles = new Map();
  }
  accountById(id) {
    return [...this.accounts.values()].find(account => String(account.id) === String(id)) ?? null;
  }
  profileFor(account) {
    if (!account) return null;
    const saved = this.profiles.get(String(account.id));
    return {
      accountId: String(account.id),
      username: account.username,
      displayName: saved?.displayName ?? account.username,
      bio: saved?.bio ?? "",
      avatarKey: saved?.avatarKey ?? null,
      createdAt: saved?.createdAt ?? null,
      updatedAt: saved?.updatedAt ?? null
    };
  }
  async getByAccountId(id) { return this.profileFor(this.accountById(id)); }
  async getByUsername(username) {
    const account = this.accounts.get(String(username).toLowerCase());
    return this.profileFor(account);
  }
  async update(id, patch) {
    const account = this.accountById(id);
    if (!account) return null;
    const previous = this.profiles.get(String(id)) ?? {};
    const now = new Date().toISOString();
    const next = { ...previous, ...patch, createdAt: previous.createdAt ?? now, updatedAt: now };
    this.profiles.set(String(id), next);
    return this.profileFor(account);
  }
}

export class PostgresProfileStore {
  constructor(pool) {
    if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL-compatible pool is required.");
    this.pool = pool;
    this.kind = "postgres";
  }
  async getByAccountId(id) {
    const result = await this.pool.query(
      `SELECT a.id AS "accountId", a.username, COALESCE(p.display_name, a.username) AS "displayName",
              COALESCE(p.bio, '') AS bio, p.avatar_key AS "avatarKey",
              p.created_at AS "createdAt", p.updated_at AS "updatedAt"
       FROM nexora_accounts a LEFT JOIN nexora_player_profiles p ON p.account_id = a.id
       WHERE a.id = $1 LIMIT 1`, [String(id)]
    );
    return result.rows[0] ?? null;
  }
  async getByUsername(username) {
    const result = await this.pool.query(
      `SELECT a.id AS "accountId", a.username, COALESCE(p.display_name, a.username) AS "displayName",
              COALESCE(p.bio, '') AS bio, p.avatar_key AS "avatarKey",
              p.created_at AS "createdAt", p.updated_at AS "updatedAt"
       FROM nexora_accounts a LEFT JOIN nexora_player_profiles p ON p.account_id = a.id
       WHERE a.username = $1 LIMIT 1`, [String(username).toLowerCase()]
    );
    return result.rows[0] ?? null;
  }
  async update(id, patch) {
    const current = await this.getByAccountId(id);
    if (!current) return null;
    const merged = { displayName: patch.displayName ?? current.displayName, bio: patch.bio ?? current.bio,
      avatarKey: Object.hasOwn(patch, "avatarKey") ? patch.avatarKey : current.avatarKey };
    await this.pool.query(
      `INSERT INTO nexora_player_profiles (account_id, display_name, bio, avatar_key)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (account_id) DO UPDATE SET display_name = EXCLUDED.display_name,
         bio = EXCLUDED.bio, avatar_key = EXCLUDED.avatar_key, updated_at = NOW()`,
      [String(id), merged.displayName, merged.bio, merged.avatarKey]
    );
    return this.getByAccountId(id);
  }
}

export function createProfileStore(accountStore) {
  if (accountStore?.kind === "postgres" && accountStore.pool) return new PostgresProfileStore(accountStore.pool);
  if (accountStore?.kind === "memory" && accountStore.byUsername instanceof Map) return new MemoryProfileStore(accountStore);
  throw new Error("Profile storage requires the configured account store.");
}
