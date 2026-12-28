//! SQLite 数据层（ADR-0004 迁移）：M1 只迁移主机 / 分组 / 凭据引用；凭据本体在 keyring。

use tauri_plugin_sql::{Migration, MigrationKind};

const MIGRATION_V1_HOSTS: &str = "
CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hosts (
    id TEXT PRIMARY KEY,
    group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 22,
    user TEXT NOT NULL,
    auth_kind TEXT NOT NULL,
    credential_ref TEXT,
    key_path TEXT,
    jump_host_id TEXT REFERENCES hosts(id) ON DELETE SET NULL,
    proxy_kind TEXT,
    proxy_address TEXT,
    proxy_port INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hosts_group_id ON hosts(group_id);
CREATE INDEX IF NOT EXISTS idx_groups_parent_id ON groups(parent_id);
";

const MIGRATION_V2_SETTINGS: &str = "
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
";

/// 数据库连接串（tauri-plugin-sql 相对 app config dir）。
pub const DATABASE_URL: &str = "sqlite:vigilx.db";

pub fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "init_hosts_and_groups",
            sql: MIGRATION_V1_HOSTS,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "init_settings",
            sql: MIGRATION_V2_SETTINGS,
            kind: MigrationKind::Up,
        },
    ]
}
