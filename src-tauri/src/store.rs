use crate::defaults::{
    default_layout, default_preferences, new_id, now_ms, preferences_with_defaults,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::path::Path;

pub struct Store {
    pub conn: Connection,
    pub path: String,
}

/// Running application version recorded in the `meta` table.
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
/// Rolling snapshot written before a new app version migrates an existing database.
pub const PRE_UPGRADE_BACKUP_FILE: &str = "atlasgit-pre-upgrade.db";

pub fn db_err(e: rusqlite::Error) -> String {
    format!("Database error: {e}")
}

/// Keeps the database and its WAL/SHM companions user-only on Unix. On Windows the per-user
/// application-data ACL protects the files.
fn harden_sqlite_files(path: &str) {
    if path == ":memory:" {
        return;
    }
    let p = Path::new(path);
    crate::fsperm::harden_private_file(p);
    for suffix in ["-wal", "-shm"] {
        let mut companion = p.as_os_str().to_os_string();
        companion.push(suffix);
        crate::fsperm::harden_private_file(Path::new(&companion));
    }
}

impl Store {
    pub fn open(path: &str) -> Result<Self, String> {
        let existed = path != ":memory:" && Path::new(path).exists();
        if path != ":memory:" {
            if let Some(parent) = Path::new(path).parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create data folder: {e}"))?;
                crate::fsperm::harden_private_dir(parent);
            }
        }
        let conn = Connection::open(path).map_err(db_err)?;
        // The database stores preferences and encrypted vault blobs: keep it user-only.
        harden_sqlite_files(path);
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;",
        )
        .map_err(db_err)?;
        // Bootstrap meta before running migrations so the version that last opened
        // the database can be compared with the running build first.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )
        .map_err(db_err)?;
        let store = Store {
            conn,
            path: path.to_string(),
        };
        let previous_version = store.get_meta("appVersion")?;
        if existed && previous_version.as_deref() != Some(APP_VERSION) {
            store.create_pre_upgrade_backup()?;
        }
        store.migrate()?;
        store.ensure_defaults()?;
        store.set_meta("appVersion", APP_VERSION)?;
        harden_sqlite_files(path);
        Ok(store)
    }

    /// Consistent snapshot of the database taken before a version upgrade runs
    /// migrations. User data (AI providers, encrypted tokens, preferences,
    /// repositories) is never dropped by an upgrade; this keeps a recoverable copy
    /// next to the live database just in case. Failure aborts the upgrade instead
    /// of silently migrating without a recoverable snapshot.
    fn create_pre_upgrade_backup(&self) -> Result<(), String> {
        if self.path == ":memory:" {
            return Ok(());
        }
        let path = Path::new(&self.path);
        let Some(parent) = path.parent() else {
            return Err(
                "Could not determine the database folder for the pre-upgrade backup.".into(),
            );
        };
        let backup = parent.join(PRE_UPGRADE_BACKUP_FILE);
        if backup.exists() {
            std::fs::remove_file(&backup)
                .map_err(|e| format!("Could not replace the pre-upgrade backup: {e}"))?;
        }
        let backup_str = backup.to_string_lossy().to_string();
        // VACUUM INTO produces a transactionally consistent snapshot (including WAL pages).
        self.conn
            .execute("VACUUM INTO ?1", params![backup_str])
            .map_err(|e| format!("Could not create the pre-upgrade database backup: {e}"))?;
        crate::fsperm::harden_private_file(&backup);
        Ok(())
    }

    fn migrate(&self) -> Result<(), String> {
        const SCHEMA_VERSION: i64 = 1;
        const SCHEMA: &str = r#"
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS preferences (profile_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS known_repos (path TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS repo_preferences (path TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS layout (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, cipher BLOB NOT NULL, hint TEXT, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS provider_configs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_providers (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, provider_id TEXT NOT NULL, model TEXT NOT NULL,
        feature TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
        requests INTEGER NOT NULL DEFAULT 1, ok INTEGER NOT NULL DEFAULT 1, error TEXT
      );
      CREATE TABLE IF NOT EXISTS radar_prefs (item_id TEXT PRIMARY KEY, pinned INTEGER NOT NULL DEFAULT 0, snoozed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS undo_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, repo_path TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL,
        before TEXT NOT NULL, after TEXT NOT NULL, head_mode TEXT NOT NULL DEFAULT 'hard', created_at INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    "#;
        self.conn
            .execute_batch("BEGIN IMMEDIATE;")
            .map_err(db_err)?;
        let result = self.conn.execute_batch(SCHEMA).and_then(|_| {
            self.conn
                .execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};"))
        });
        match result {
            Ok(()) => {
                if let Err(e) = self.conn.execute_batch("COMMIT;") {
                    let _ = self.conn.execute_batch("ROLLBACK;");
                    return Err(db_err(e));
                }
                Ok(())
            }
            Err(e) => {
                let _ = self.conn.execute_batch("ROLLBACK;");
                Err(db_err(e))
            }
        }
    }

    fn ensure_defaults(&self) -> Result<(), String> {
        if self.list_profiles()?.is_empty() {
            let id = new_id("");
            let profile = json!({
                "id": id,
                "name": "Default Profile",
                "avatarColor": "#6f8cff",
                "initials": "DP",
                "authorName": "",
                "authorEmail": "",
                "signCommitsByDefault": false,
                "signTagsByDefault": false,
                "useLocalSshAgent": true,
                "syncGitConfig": false,
                "createdAt": now_ms()
            });
            self.conn
                .execute(
                    "INSERT INTO profiles (id, data, created_at) VALUES (?, ?, ?)",
                    params![
                        id,
                        profile.to_string(),
                        profile["createdAt"].as_i64().unwrap_or(0)
                    ],
                )
                .map_err(db_err)?;
            self.conn
                .execute(
                    "INSERT OR REPLACE INTO preferences (profile_id, data) VALUES (?, ?)",
                    params![id, default_preferences().to_string()],
                )
                .map_err(db_err)?;
            self.set_meta("activeProfileId", &id)?;
        }
        if self.get_meta("activeProfileId")?.is_none() {
            if let Some(first) = self.list_profiles()?.first() {
                let id = first["id"].as_str().unwrap_or("").to_string();
                self.set_meta("activeProfileId", &id)?;
            }
        }
        let has_layout: Option<i64> = self
            .conn
            .query_row("SELECT 1 FROM layout WHERE id = 1", [], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        if has_layout.is_none() {
            self.set_layout(&default_layout(), None)?;
        }
        Ok(())
    }

    // ---------- meta / kv ----------
    pub fn get_meta(&self, key: &str) -> Result<Option<String>, String> {
        self.conn
            .query_row("SELECT value FROM meta WHERE key = ?", params![key], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .map_err(db_err)
    }

    pub fn set_meta(&self, key: &str, value: &str) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn get_kv(&self, key: &str) -> Result<Option<String>, String> {
        self.conn
            .query_row("SELECT value FROM kv WHERE key = ?", params![key], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .map_err(db_err)
    }

    pub fn set_kv(&self, key: &str, value: &str) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn delete_kv(&self, key: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM kv WHERE key = ?", params![key])
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- profiles ----------
    pub fn list_profiles(&self) -> Result<Vec<Value>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT data FROM profiles ORDER BY created_at ASC")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .filter_map(|r| r.ok())
            .map(|raw| serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null))
            .collect();
        Ok(rows)
    }

    pub fn get_profile(&self, id: &str) -> Result<Option<Value>, String> {
        let raw: Option<String> = self
            .conn
            .query_row("SELECT data FROM profiles WHERE id = ?", params![id], |r| {
                r.get(0)
            })
            .optional()
            .map_err(db_err)?;
        Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub fn create_profile(&self, profile: &Value) -> Result<(), String> {
        let id = profile["id"].as_str().unwrap_or("");
        let created = profile["createdAt"].as_i64().unwrap_or_else(now_ms);
        self.conn
            .execute(
                "INSERT INTO profiles (id, data, created_at) VALUES (?, ?, ?)",
                params![id, profile.to_string(), created],
            )
            .map_err(db_err)?;
        self.conn
            .execute(
                "INSERT OR REPLACE INTO preferences (profile_id, data) VALUES (?, ?)",
                params![id, default_preferences().to_string()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn update_profile(&self, profile: &Value) -> Result<(), String> {
        let id = profile["id"].as_str().unwrap_or("");
        self.conn
            .execute(
                "UPDATE profiles SET data = ? WHERE id = ?",
                params![profile.to_string(), id],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn delete_profile(&self, id: &str) -> Result<bool, String> {
        let all = self.list_profiles()?;
        if all.len() <= 1 {
            return Ok(false);
        }
        self.conn
            .execute("DELETE FROM profiles WHERE id = ?", params![id])
            .map_err(db_err)?;
        self.conn
            .execute("DELETE FROM preferences WHERE profile_id = ?", params![id])
            .map_err(db_err)?;
        self.cleanup_profile_data(id)?;
        if self.get_active_profile_id()? == id {
            if let Some(next) = self.list_profiles()?.first() {
                let next_id = next["id"].as_str().unwrap_or("").to_string();
                self.set_meta("activeProfileId", &next_id)?;
            }
        }
        Ok(true)
    }

    /// Removes every piece of data scoped to a deleted profile: provider configs, AI
    /// providers, their encrypted credentials and profile-scoped kv entries.
    fn cleanup_profile_data(&self, id: &str) -> Result<usize, String> {
        let mut removed = 0usize;
        let provider_ids: Vec<String> = self
            .list_provider_configs()?
            .into_iter()
            .filter(|c| c["profileId"].as_str() == Some(id))
            .filter_map(|c| c["id"].as_str().map(|s| s.to_string()))
            .collect();
        for pid in provider_ids {
            self.conn
                .execute("DELETE FROM provider_configs WHERE id = ?", params![pid])
                .map_err(db_err)?;
            for key in [
                format!("provider:{pid}"),
                format!("provider:{pid}:refresh"),
                format!("provider:{pid}:client-secret"),
            ] {
                removed += self
                    .conn
                    .execute("DELETE FROM credentials WHERE id = ?", params![key])
                    .map_err(db_err)?;
            }
            removed += 1;
        }
        let ai_ids: Vec<String> = self
            .list_ai_providers()?
            .into_iter()
            .filter(|c| c["profileId"].as_str() == Some(id))
            .filter_map(|c| c["id"].as_str().map(|s| s.to_string()))
            .collect();
        for aid in ai_ids {
            self.conn
                .execute("DELETE FROM ai_providers WHERE id = ?", params![aid])
                .map_err(db_err)?;
            removed += self
                .conn
                .execute(
                    "DELETE FROM credentials WHERE id = ?",
                    params![format!("ai:{aid}")],
                )
                .map_err(db_err)?;
            removed += 1;
        }
        removed += self
            .conn
            .execute(
                "DELETE FROM credentials WHERE id = ?",
                params![format!("team:token:{id}")],
            )
            .map_err(db_err)?;
        removed += self
            .conn
            .execute(
                "DELETE FROM kv WHERE key IN (?, ?)",
                params![
                    format!("sessionLayout:{id}"),
                    format!("team:serverUrl:{id}")
                ],
            )
            .map_err(db_err)?;
        Ok(removed)
    }

    /// Periodic SQLite garbage collection: prunes aged AI usage rows, stale undo journal
    /// entries, orphaned profile data and orphaned kv entries, then checkpoints the WAL
    /// and vacuums the database when a meaningful amount of free pages has accumulated.
    /// Returns a JSON summary with counts and reclaimed bytes.
    pub fn gc_database(&self, now: i64, retention_days: i64) -> Result<Value, String> {
        let retention_days = retention_days.clamp(1, 365);
        let retention_ms = retention_days * 86_400_000;
        let usage_cutoff = now - retention_days.max(180) * 86_400_000;
        let undo_undone_cutoff = now - 7 * 86_400_000;
        let undo_cutoff = now - retention_ms;

        let ai_usage_deleted = self
            .conn
            .execute("DELETE FROM ai_usage WHERE ts < ?", params![usage_cutoff])
            .map_err(db_err)?;
        let undo_deleted = self
            .conn
            .execute(
                "DELETE FROM undo_entries WHERE (undone = 1 AND created_at < ?) OR created_at < ?",
                params![undo_undone_cutoff, undo_cutoff],
            )
            .map_err(db_err)?;
        let orphan_prefs = self
            .conn
            .execute(
                "DELETE FROM preferences WHERE profile_id NOT IN (SELECT id FROM profiles)",
                [],
            )
            .map_err(db_err)?;

        // Orphaned profile-scoped records (profiles removed by older versions before cleanup existed).
        let mut orphan_providers = 0usize;
        let mut orphan_ai = 0usize;
        let mut credentials_deleted = 0usize;
        let profile_ids: std::collections::HashSet<String> = self
            .list_profiles()?
            .into_iter()
            .filter_map(|p| p["id"].as_str().map(|s| s.to_string()))
            .collect();
        for c in self.list_provider_configs()? {
            if let Some(pid) = c["profileId"].as_str() {
                if !pid.is_empty() && !profile_ids.contains(pid) {
                    if let Some(cid) = c["id"].as_str() {
                        self.conn
                            .execute("DELETE FROM provider_configs WHERE id = ?", params![cid])
                            .map_err(db_err)?;
                        orphan_providers += 1;
                        for key in [
                            format!("provider:{cid}"),
                            format!("provider:{cid}:refresh"),
                            format!("provider:{cid}:client-secret"),
                        ] {
                            credentials_deleted += self
                                .conn
                                .execute("DELETE FROM credentials WHERE id = ?", params![key])
                                .map_err(db_err)?;
                        }
                    }
                }
            }
        }
        for c in self.list_ai_providers()? {
            if let Some(pid) = c["profileId"].as_str() {
                if !pid.is_empty() && !profile_ids.contains(pid) {
                    if let Some(aid) = c["id"].as_str() {
                        self.conn
                            .execute("DELETE FROM ai_providers WHERE id = ?", params![aid])
                            .map_err(db_err)?;
                        orphan_ai += 1;
                        credentials_deleted += self
                            .conn
                            .execute(
                                "DELETE FROM credentials WHERE id = ?",
                                params![format!("ai:{aid}")],
                            )
                            .map_err(db_err)?;
                    }
                }
            }
        }
        let known_paths: std::collections::HashSet<String> = self
            .list_known_repos()?
            .into_iter()
            .filter_map(|r| r["path"].as_str().map(|s| s.to_string()))
            .collect();
        // Find orphaned kv entries: profile- or repo-scoped keys whose owner no longer exists.
        let mut kv_keys: Vec<String> = Vec::new();
        {
            let mut stmt = self.conn.prepare("SELECT key FROM kv").map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(db_err)?;
            for row in rows.flatten() {
                let is_profile_key = row.starts_with("sessionLayout:")
                    || row.starts_with("team:serverUrl:")
                    || row.starts_with("team:token:");
                if is_profile_key {
                    let suffix = row.split_once(':').map(|(_, rest)| rest).unwrap_or("");
                    let pid = if row.starts_with("team:") {
                        suffix.split_once(':').map(|(p, _)| p).unwrap_or(suffix)
                    } else {
                        suffix
                    };
                    if !profile_ids.contains(pid) {
                        kv_keys.push(row);
                    }
                } else if let Some(repo) = row.strip_prefix("undoPending:") {
                    if !known_paths.contains(repo) && !std::path::Path::new(repo).exists() {
                        kv_keys.push(row.clone());
                    }
                } else if let Some(repo) = row.strip_prefix("pinned:") {
                    if !known_paths.contains(repo) && !std::path::Path::new(repo).exists() {
                        kv_keys.push(row.clone());
                    }
                }
            }
        }
        let mut orphan_kv = 0usize;
        for key in kv_keys {
            orphan_kv += self
                .conn
                .execute("DELETE FROM kv WHERE key = ?", params![key])
                .map_err(db_err)?;
        }
        // Orphaned team tokens in credentials whose profile no longer exists.
        {
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM credentials WHERE id LIKE 'team:token:%'")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(db_err)?;
            let ids: Vec<String> = rows.flatten().collect();
            for cid in ids {
                let pid = cid.trim_start_matches("team:token:");
                if !profile_ids.contains(pid) {
                    credentials_deleted += self
                        .conn
                        .execute("DELETE FROM credentials WHERE id = ?", params![cid])
                        .map_err(db_err)?;
                }
            }
        }

        let pragma_i64 = |sql: &str| -> i64 {
            self.conn
                .query_row(sql, [], |r| r.get::<_, i64>(0))
                .unwrap_or(0)
        };
        let page_size = pragma_i64("PRAGMA page_size").max(1);
        let page_count = pragma_i64("PRAGMA page_count").max(1);
        let freelist = pragma_i64("PRAGMA freelist_count");
        let before_bytes = page_size * page_count;
        let _ = self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        let _ = self.conn.execute_batch("PRAGMA optimize;");
        let free_ratio = freelist as f64 / page_count as f64;
        let mut vacuumed = false;
        if (freelist > 64 || free_ratio > 0.15) && self.conn.execute_batch("VACUUM;").is_ok() {
            vacuumed = true;
            let _ = self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        }
        let after_bytes = page_size * pragma_i64("PRAGMA page_count").max(1);
        Ok(json!({
            "aiUsageDeleted": ai_usage_deleted,
            "undoEntriesDeleted": undo_deleted,
            "orphanPreferencesDeleted": orphan_prefs,
            "orphanProvidersDeleted": orphan_providers,
            "orphanAiProvidersDeleted": orphan_ai,
            "orphanKvDeleted": orphan_kv,
            "credentialsDeleted": credentials_deleted,
            "vacuumed": vacuumed,
            "dbBytesBefore": before_bytes,
            "dbBytesAfter": after_bytes,
            "freedBytes": (before_bytes - after_bytes).max(0)
        }))
    }

    pub fn get_active_profile_id(&self) -> Result<String, String> {
        if let Some(id) = self.get_meta("activeProfileId")? {
            return Ok(id);
        }
        Ok(self
            .list_profiles()?
            .first()
            .and_then(|p| p["id"].as_str())
            .unwrap_or("")
            .to_string())
    }

    pub fn set_active_profile_id(&self, id: &str) -> Result<(), String> {
        if self.get_profile(id)?.is_none() {
            return Err("Profile not found".into());
        }
        self.set_meta("activeProfileId", id)
    }

    pub fn get_preferences(&self, profile_id: &str) -> Result<Value, String> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT data FROM preferences WHERE profile_id = ?",
                params![profile_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        Ok(preferences_with_defaults(raw.as_deref()))
    }

    pub fn save_preferences(&self, profile_id: &str, prefs: &Value) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO preferences (profile_id, data) VALUES (?, ?) ON CONFLICT(profile_id) DO UPDATE SET data = excluded.data",
                params![profile_id, prefs.to_string()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- known repos ----------
    pub fn list_known_repos(&self) -> Result<Vec<Value>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT data FROM known_repos")
            .map_err(db_err)?;
        let mut rows: Vec<Value> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .filter_map(|r| r.ok())
            .map(|raw| serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null))
            .collect();
        rows.sort_by_key(|v| std::cmp::Reverse(v["lastOpenedAt"].as_i64().unwrap_or(0)));
        Ok(rows)
    }

    pub fn get_known_repo(&self, path: &str) -> Result<Option<Value>, String> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT data FROM known_repos WHERE path = ?",
                params![path],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub fn upsert_known_repo(&self, repo: &Value) -> Result<(), String> {
        let path = repo["path"].as_str().unwrap_or("");
        self.conn
            .execute(
                "INSERT INTO known_repos (path, data) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data",
                params![path, repo.to_string()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    /// Create or update a known repository record. Missing fields are filled
    /// with sensible defaults; existing fields are preserved unless overridden.
    pub fn touch_known_repo(&self, path: &str, partial: &Value) -> Result<Value, String> {
        let existing = self.get_known_repo(path)?;
        let name = Path::new(path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(path)
            .to_string();
        let mut repo = json!({
            "path": path,
            "name": name,
            "bookmark": false,
            "lastOpenedAt": now_ms()
        });
        if let Some(Value::Object(existing_map)) = existing {
            let obj = repo.as_object_mut().unwrap();
            for (k, v) in existing_map {
                obj.insert(k, v);
            }
        }
        if let Value::Object(p) = partial {
            let obj = repo.as_object_mut().unwrap();
            for (k, v) in p {
                if !v.is_null() {
                    obj.insert(k.clone(), v.clone());
                }
            }
        }
        self.upsert_known_repo(&repo)?;
        Ok(repo)
    }

    pub fn remove_known_repo(&self, path: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM known_repos WHERE path = ?", params![path])
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- workspaces ----------
    pub fn list_workspaces(&self) -> Result<Vec<Value>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT data FROM workspaces ORDER BY updated_at DESC")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .filter_map(|r| r.ok())
            .map(|raw| serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null))
            .collect();
        Ok(rows)
    }

    pub fn save_workspace(&self, ws: &Value) -> Result<(), String> {
        let id = ws["id"].as_str().unwrap_or("");
        let updated = ws["updatedAt"].as_i64().unwrap_or_else(now_ms);
        self.conn
            .execute(
                "INSERT INTO workspaces (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
                params![id, ws.to_string(), updated],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn delete_workspace(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM workspaces WHERE id = ?", params![id])
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- layout (profile scoped) ----------
    pub fn get_layout(&self, profile_id: &str) -> Result<Value, String> {
        let base = default_layout();
        let scoped: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM kv WHERE key = ?",
                params![format!("sessionLayout:{profile_id}")],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        let raw = match scoped {
            Some(s) => Some(s),
            None => self
                .conn
                .query_row("SELECT data FROM layout WHERE id = 1", [], |r| {
                    r.get::<_, String>(0)
                })
                .optional()
                .map_err(db_err)?,
        };
        let parsed = raw
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(Value::Null);
        let mut merged = base;
        if let (Value::Object(b), Value::Object(o)) = (&mut merged, parsed) {
            for (k, v) in o {
                b.insert(k, v);
            }
        }
        Ok(merged)
    }

    pub fn set_layout(&self, layout: &Value, profile_id: Option<&str>) -> Result<(), String> {
        let pid = match profile_id {
            Some(p) => p.to_string(),
            None => self.get_active_profile_id()?,
        };
        self.set_kv(&format!("sessionLayout:{pid}"), &layout.to_string())?;
        self.conn
            .execute(
                "INSERT INTO layout (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
                params![layout.to_string()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- credentials ----------
    pub fn set_credential(&self, id: &str, cipher: &[u8], hint: &str) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO credentials (id, cipher, hint, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET cipher = excluded.cipher, hint = excluded.hint, updated_at = excluded.updated_at",
                params![id, cipher, hint, now_ms()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn get_credential(&self, id: &str) -> Result<Option<(Vec<u8>, String)>, String> {
        self.conn
            .query_row(
                "SELECT cipher, hint FROM credentials WHERE id = ?",
                params![id],
                |r| {
                    Ok((
                        r.get::<_, Vec<u8>>(0)?,
                        r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    ))
                },
            )
            .optional()
            .map_err(db_err)
    }

    pub fn delete_credential(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM credentials WHERE id = ?", params![id])
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- provider / AI configs ----------
    pub fn list_provider_configs(&self) -> Result<Vec<Value>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT data FROM provider_configs")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .filter_map(|r| r.ok())
            .map(|raw| serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null))
            .collect();
        Ok(rows)
    }

    pub fn get_provider_config(&self, id: &str) -> Result<Option<Value>, String> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT data FROM provider_configs WHERE id = ?",
                params![id],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub fn save_provider_config(&self, config: &Value) -> Result<(), String> {
        let id = config["id"].as_str().unwrap_or("");
        self.conn
            .execute(
                "INSERT INTO provider_configs (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
                params![id, config.to_string()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn delete_provider_config(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM provider_configs WHERE id = ?", params![id])
            .map_err(db_err)?;
        Ok(())
    }

    pub fn list_ai_providers(&self) -> Result<Vec<Value>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT data FROM ai_providers")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .filter_map(|r| r.ok())
            .map(|raw| serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null))
            .collect();
        Ok(rows)
    }

    pub fn get_ai_provider(&self, id: &str) -> Result<Option<Value>, String> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT data FROM ai_providers WHERE id = ?",
                params![id],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub fn save_ai_provider(&self, config: &Value) -> Result<(), String> {
        let id = config["id"].as_str().unwrap_or("");
        self.conn
            .execute(
                "INSERT INTO ai_providers (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
                params![id, config.to_string()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn delete_ai_provider(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM ai_providers WHERE id = ?", params![id])
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- AI usage ----------
    #[allow(clippy::too_many_arguments)]
    pub fn add_ai_usage(
        &self,
        ts: i64,
        provider_id: &str,
        model: &str,
        feature: &str,
        input_tokens: i64,
        output_tokens: i64,
        requests: i64,
        ok: bool,
        error: Option<&str>,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO ai_usage (ts, provider_id, model, feature, input_tokens, output_tokens, requests, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![ts, provider_id, model, feature, input_tokens, output_tokens, requests, if ok { 1 } else { 0 }, error],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn list_ai_usage(&self, limit: i64) -> Result<Vec<Value>, String> {
        let mut stmt = self.conn.prepare("SELECT id, ts, provider_id, model, feature, input_tokens, output_tokens, requests, ok, error FROM ai_usage ORDER BY id DESC LIMIT ?").map_err(db_err)?;
        let rows = stmt
            .query_map(params![limit], |r| {
                let error: Option<String> = r.get(9)?;
                Ok(json!({
                    "id": r.get::<_, i64>(0)?,
                    "ts": r.get::<_, i64>(1)?,
                    "providerId": r.get::<_, String>(2)?,
                    "model": r.get::<_, String>(3)?,
                    "feature": r.get::<_, String>(4)?,
                    "inputTokens": r.get::<_, i64>(5)?,
                    "outputTokens": r.get::<_, i64>(6)?,
                    "requests": r.get::<_, i64>(7)?,
                    "ok": r.get::<_, i64>(8)? == 1,
                    "error": error
                }))
            })
            .map_err(db_err)?
            .filter_map(|r| r.ok())
            .collect();
        Ok(rows)
    }

    pub fn ai_usage_today(&self, start_ms: i64) -> Result<(i64, i64), String> {
        self.conn
            .query_row(
                "SELECT COALESCE(SUM(requests), 0), COALESCE(SUM(input_tokens + output_tokens), 0) FROM ai_usage WHERE ts >= ?",
                params![start_ms],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
            )
            .map_err(db_err)
    }

    pub fn clear_ai_usage(&self) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM ai_usage", [])
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- radar prefs ----------
    pub fn get_radar_prefs(&self) -> Result<Value, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT item_id, pinned, snoozed FROM radar_prefs")
            .map_err(db_err)?;
        let mut map = serde_json::Map::new();
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })
            .map_err(db_err)?;
        for row in rows.flatten() {
            map.insert(
                row.0,
                json!({ "pinned": row.1 == 1, "snoozed": row.2 == 1 }),
            );
        }
        Ok(Value::Object(map))
    }

    pub fn set_radar_pref(
        &self,
        item_id: &str,
        pinned: Option<bool>,
        snoozed: Option<bool>,
    ) -> Result<(), String> {
        let current: Option<(i64, i64)> = self
            .conn
            .query_row(
                "SELECT pinned, snoozed FROM radar_prefs WHERE item_id = ?",
                params![item_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(db_err)?;
        let (cp, cs) = current.unwrap_or((0, 0));
        let p = pinned.map(|v| if v { 1 } else { 0 }).unwrap_or(cp);
        let s = snoozed.map(|v| if v { 1 } else { 0 }).unwrap_or(cs);
        self.conn
            .execute(
                "INSERT INTO radar_prefs (item_id, pinned, snoozed) VALUES (?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET pinned = excluded.pinned, snoozed = excluded.snoozed",
                params![item_id, p, s],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // ---------- undo journal ----------
    pub fn add_undo_entry(
        &self,
        repo_path: &str,
        label: &str,
        kind: &str,
        before: &Value,
        after: &Value,
        head_mode: &str,
    ) -> Result<i64, String> {
        self.conn
            .execute(
                "DELETE FROM undo_entries WHERE repo_path = ? AND undone = 1",
                params![repo_path],
            )
            .map_err(db_err)?;
        self.conn
            .execute(
                "INSERT INTO undo_entries (repo_path, label, kind, before, after, head_mode, created_at, undone) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
                params![repo_path, label, kind, before.to_string(), after.to_string(), head_mode, now_ms()],
            )
            .map_err(db_err)?;
        self.conn
            .execute(
                "DELETE FROM undo_entries WHERE repo_path = ? AND id NOT IN (SELECT id FROM undo_entries WHERE repo_path = ? ORDER BY id DESC LIMIT 50)",
                params![repo_path, repo_path],
            )
            .map_err(db_err)?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn get_undo_top(&self, repo_path: &str) -> Result<Option<Value>, String> {
        let row = self
            .conn
            .query_row(
                "SELECT id, repo_path, label, kind, before, after, head_mode, created_at, undone FROM undo_entries WHERE repo_path = ? AND undone = 0 ORDER BY id DESC LIMIT 1",
                params![repo_path],
                |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "repoPath": r.get::<_, String>(1)?,
                        "label": r.get::<_, String>(2)?,
                        "kind": r.get::<_, String>(3)?,
                        "before": r.get::<_, String>(4)?,
                        "after": r.get::<_, String>(5)?,
                        "headMode": r.get::<_, String>(6)?,
                        "createdAt": r.get::<_, i64>(7)?,
                        "undone": r.get::<_, i64>(8)? == 1
                    }))
                },
            )
            .optional()
            .map_err(db_err)?;
        Ok(row)
    }

    pub fn get_redo_top(&self, repo_path: &str) -> Result<Option<Value>, String> {
        let row = self
            .conn
            .query_row(
                "SELECT id, repo_path, label, kind, before, after, head_mode, created_at, undone FROM undo_entries WHERE repo_path = ? AND undone = 1 ORDER BY id ASC LIMIT 1",
                params![repo_path],
                |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "repoPath": r.get::<_, String>(1)?,
                        "label": r.get::<_, String>(2)?,
                        "kind": r.get::<_, String>(3)?,
                        "before": r.get::<_, String>(4)?,
                        "after": r.get::<_, String>(5)?,
                        "headMode": r.get::<_, String>(6)?,
                        "createdAt": r.get::<_, i64>(7)?,
                        "undone": r.get::<_, i64>(8)? == 1
                    }))
                },
            )
            .optional()
            .map_err(db_err)?;
        Ok(row)
    }

    pub fn mark_undone(&self, id: i64, undone: bool) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE undo_entries SET undone = ? WHERE id = ?",
                params![if undone { 1 } else { 0 }, id],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn clear_undo(&self, repo_path: &str) -> Result<(), String> {
        self.conn
            .execute(
                "DELETE FROM undo_entries WHERE repo_path = ?",
                params![repo_path],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn clear_local_data(&self) -> Result<(), String> {
        self.conn
            .execute_batch("DELETE FROM known_repos; DELETE FROM repo_preferences; DELETE FROM workspaces; DELETE FROM undo_entries; DELETE FROM radar_prefs; DELETE FROM layout; DELETE FROM kv WHERE key LIKE 'pinned:%' OR key LIKE 'sessionLayout:%' OR key LIKE 'undoPending:%' OR key = 'agentSessions';")
            .map_err(db_err)?;
        Ok(())
    }
}
