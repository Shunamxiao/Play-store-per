'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

let _db = null;

function resolveDbPath() {
  const configured = String(process.env.GP_PREREG_DB_PATH || '').trim();
  if (configured) return path.resolve(configured);
  return path.join(__dirname, '..', 'data', 'gp_prereg.db');
}

function initSchema(db) {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_config (
      config_group TEXT NOT NULL,
      config_key   TEXT NOT NULL,
      config_value TEXT,
      description  TEXT,
      updated_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (config_group, config_key)
    );

    CREATE TABLE IF NOT EXISTS gp_prereg_games (
      package_name    TEXT PRIMARY KEY,
      title           TEXT,
      icon_url        TEXT,
      developer       TEXT,
      gp_url          TEXT,
      regions_json    TEXT NOT NULL DEFAULT '[]',
      first_seen_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      last_seen_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      is_new          INTEGER NOT NULL DEFAULT 1,
      new_since       TEXT,
      raw_json        TEXT,
      created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_gp_prereg_is_new    ON gp_prereg_games(is_new, last_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_gp_prereg_last_seen ON gp_prereg_games(last_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_gp_prereg_title     ON gp_prereg_games(title);

    CREATE TABLE IF NOT EXISTS gp_prereg_daily_snapshot (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      snap_date      TEXT NOT NULL,
      region         TEXT NOT NULL,
      package_name   TEXT NOT NULL,
      title          TEXT,
      rank_in_region INTEGER,
      raw_json       TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(snap_date, region, package_name)
    );
    CREATE INDEX IF NOT EXISTS idx_gp_prereg_snap_date_region ON gp_prereg_daily_snapshot(snap_date DESC, region);
    CREATE INDEX IF NOT EXISTS idx_gp_prereg_snap_package     ON gp_prereg_daily_snapshot(package_name);
  `);
}

function getDb() {
  if (_db) return _db;
  const dbPath = resolveDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  _db = new Database(dbPath);
  initSchema(_db);
  return _db;
}

function closeDb() {
  if (!_db) return;
  try { _db.close(); } finally { _db = null; }
}

module.exports = { getDb, closeDb, initSchema, resolveDbPath };
