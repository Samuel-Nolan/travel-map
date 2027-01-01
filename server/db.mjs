import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      city TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      passcode_hash TEXT NOT NULL,
      forked_from TEXT,
      center_lng REAL NOT NULL,
      center_lat REAL NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_days (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      day_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      date_label TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#2563EB'
    );

    CREATE TABLE IF NOT EXISTS trip_stops (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      day_id TEXT REFERENCES trip_days(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      poi_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      lng REAL NOT NULL,
      lat REAL NOT NULL,
      category TEXT NOT NULL DEFAULT 'scenic',
      stay_minutes INTEGER NOT NULL DEFAULT 0,
      closed_info TEXT NOT NULL DEFAULT '',
      reservation_note TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      cost_estimate INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS route_segments (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      day_id TEXT NOT NULL REFERENCES trip_days(id) ON DELETE CASCADE,
      from_stop_id TEXT NOT NULL REFERENCES trip_stops(id) ON DELETE CASCADE,
      to_stop_id TEXT NOT NULL REFERENCES trip_stops(id) ON DELETE CASCADE,
      travel_mode TEXT NOT NULL DEFAULT 'walking',
      distance_m INTEGER NOT NULL DEFAULT 0,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      polyline_json TEXT NOT NULL DEFAULT '[]',
      source TEXT NOT NULL DEFAULT 'estimated',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS poi_search_cache (
      cache_key TEXT PRIMARY KEY,
      results_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stop_photos (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      stop_id TEXT NOT NULL REFERENCES trip_stops(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_cover INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_snapshots (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      after_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trip_days_trip ON trip_days(trip_id, day_index);
    CREATE INDEX IF NOT EXISTS idx_trip_snapshots_trip ON trip_snapshots(trip_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_stop_photos_stop ON stop_photos(stop_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_trip_stops_trip_day ON trip_stops(trip_id, day_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_route_segments_trip_day ON route_segments(trip_id, day_id);
  `);

  return db;
}

export function getOrCreateTokenSecret(db) {
  const row = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get('token_secret');
  if (row && row.value) return row.value;

  const secret = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(
    'token_secret',
    secret
  );
  return secret;
}
