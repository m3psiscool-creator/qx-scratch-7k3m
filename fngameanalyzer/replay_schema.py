REPLAY_SCHEMA = """
CREATE TABLE IF NOT EXISTS personal_replays(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, digest TEXT NOT NULL, size INTEGER NOT NULL,
 created BIGINT NOT NULL, until_ts BIGINT NOT NULL, status TEXT NOT NULL,
 selected TEXT NOT NULL, result TEXT, lease TEXT, attempts INTEGER NOT NULL DEFAULT 0,
 UNIQUE(owner,digest));
CREATE INDEX IF NOT EXISTS personal_replays_owner ON personal_replays(owner,created);
CREATE TABLE IF NOT EXISTS personal_replay_parts(
 replay TEXT NOT NULL, part INTEGER NOT NULL, data BYTEA NOT NULL, PRIMARY KEY(replay,part));
CREATE TABLE IF NOT EXISTS personal_replay_files(
 replay TEXT PRIMARY KEY, retain_until BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS personal_replay_files_expiry ON personal_replay_files(retain_until);
"""
