import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { openDatabase, getOrCreateTokenSecret } from './db.mjs';
import { hashPasscode, verifyPasscode, signEditToken, verifyEditToken } from './auth.mjs';
import { estimateRouteSegment } from './geo.mjs';
import { seedIfEmpty, BUILT_IN_POIS, CITY_CENTERS, CITY_SLUGS, DAY_PALETTE } from './seed.mjs';

const VALID_CATEGORIES = new Set(['scenic', 'food', 'hotel', 'cafe', 'transport', 'photo']);
const VALID_MODES = new Set(['walking', 'transit', 'driving', 'riding']);
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PHOTOS_PER_STOP = 9;
const PHOTO_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const PHOTO_PRUNE_AT = '04:00';
const PHOTO_MIME_BY_EXT = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// 只信任文件头，不信任 Content-Type，避免把任意文件写进 uploads 目录
function detectImageExt(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

// ---- 撤销：只在删除类操作前记录整份行程状态 ----
function tripStateFingerprint(db, tripId) {
  const rows = [
    ...db.prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY id').all(tripId),
    ...db.prepare('SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY id').all(tripId),
    ...db.prepare('SELECT * FROM route_segments WHERE trip_id = ? ORDER BY id').all(tripId),
    ...db.prepare('SELECT * FROM stop_photos WHERE trip_id = ? ORDER BY id').all(tripId),
  ];
  return crypto.createHash('sha1').update(JSON.stringify(rows)).digest('hex');
}

// 撤销只针对「上一步」：任何新的修改都会丢弃旧快照，避免整本行程的历史副本堆积
function clearSnapshots(db, tripId) {
  db.prepare('DELETE FROM trip_snapshots WHERE trip_id = ?').run(tripId);
}

// 旧版本每本行程最多留 10 份快照；撤销只用最近一条，启动时把用不到的历史副本清掉
function pruneStaleSnapshots(db) {
  db.prepare(
    `DELETE FROM trip_snapshots
     WHERE id NOT IN (
       SELECT id FROM (
         SELECT id, ROW_NUMBER() OVER (
           PARTITION BY trip_id ORDER BY created_at DESC, rowid DESC
         ) AS rn
         FROM trip_snapshots
       ) WHERE rn = 1
     )`
  ).run();
}

function captureSnapshot(db, tripId, label) {
  const snapshot = {
    days: db.prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(tripId),
    stops: db
      .prepare('SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY sort_order, created_at')
      .all(tripId),
    segments: db.prepare('SELECT * FROM route_segments WHERE trip_id = ?').all(tripId),
    photos: db.prepare('SELECT * FROM stop_photos WHERE trip_id = ?').all(tripId),
  };

  // 每本行程最多一条快照：连续删除时只留最近一次
  clearSnapshots(db, tripId);

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO trip_snapshots (id, trip_id, label, payload_json, after_hash, created_at)
     VALUES (?, ?, ?, ?, '', ?)`
  ).run(id, tripId, label, JSON.stringify(snapshot), new Date().toISOString());

  return id;
}

// 删除动作完成后记录指纹：撤销时若当前状态与它不一致，说明之后又有改动，需要用户确认
function sealSnapshot(db, snapshotId, tripId) {
  db.prepare('UPDATE trip_snapshots SET after_hash = ? WHERE id = ?').run(
    tripStateFingerprint(db, tripId),
    snapshotId
  );
}

function restoreSnapshot(db, tripId, payloadJson) {
  const snap = JSON.parse(payloadJson);

  db.prepare('DELETE FROM route_segments WHERE trip_id = ?').run(tripId);
  db.prepare('DELETE FROM stop_photos WHERE trip_id = ?').run(tripId);
  db.prepare('DELETE FROM trip_stops WHERE trip_id = ?').run(tripId);
  db.prepare('DELETE FROM trip_days WHERE trip_id = ?').run(tripId);

  const insertDay = db.prepare(
    `INSERT INTO trip_days (id, trip_id, day_index, title, date_label, summary, color)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const day of snap.days) {
    insertDay.run(day.id, tripId, day.day_index, day.title, day.date_label, day.summary, day.color);
  }

  const insertStop = db.prepare(
    `INSERT INTO trip_stops (id, trip_id, day_id, sort_order, poi_id, name, address, lng, lat, category, stay_minutes, closed_info, reservation_note, notes, cost_estimate, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const stop of snap.stops) {
    insertStop.run(
      stop.id,
      tripId,
      stop.day_id,
      stop.sort_order,
      stop.poi_id,
      stop.name,
      stop.address,
      stop.lng,
      stop.lat,
      stop.category,
      stop.stay_minutes,
      stop.closed_info,
      stop.reservation_note,
      stop.notes,
      stop.cost_estimate,
      stop.created_at
    );
  }

  const insertSeg = db.prepare(
    `INSERT INTO route_segments (id, trip_id, day_id, from_stop_id, to_stop_id, travel_mode, distance_m, duration_sec, polyline_json, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const seg of snap.segments) {
    insertSeg.run(
      seg.id,
      tripId,
      seg.day_id,
      seg.from_stop_id,
      seg.to_stop_id,
      seg.travel_mode,
      seg.distance_m,
      seg.duration_sec,
      seg.polyline_json,
      seg.source,
      seg.updated_at
    );
  }

  const insertPhoto = db.prepare(
    `INSERT INTO stop_photos (id, trip_id, stop_id, file_name, mime_type, byte_size, sort_order, is_cover, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const photo of snap.photos) {
    insertPhoto.run(
      photo.id,
      tripId,
      photo.stop_id,
      photo.file_name,
      photo.mime_type,
      photo.byte_size,
      photo.sort_order,
      photo.is_cover,
      photo.created_at
    );
  }
}

// 删除后的图片文件先留着（撤销要用），超过宽限期且无人引用才清理；返回删除的文件数
function pruneOrphanPhotos(db, dir) {
  if (!fs.existsSync(dir)) return 0;
  const referenced = new Set(
    db.prepare('SELECT file_name FROM stop_photos').all().map((row) => row.file_name)
  );
  const cutoff = Date.now() - PHOTO_GRACE_MS;
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    if (referenced.has(name)) continue;
    const filePath = path.join(dir, name);
    try {
      if (fs.statSync(filePath).mtimeMs < cutoff) {
        fs.rmSync(filePath, { force: true });
        removed += 1;
      }
    } catch {
      // 单个文件清理失败不影响主流程
    }
  }
  return removed;
}

// 距离下一个「每天 HH:MM」还有多少毫秒（按本地时区）
function msUntilNextDaily(hhmm) {
  const [rawHour, rawMinute] = String(hhmm).split(':');
  const hour = Math.min(23, Math.max(0, Number(rawHour) || 0));
  const minute = Math.min(59, Math.max(0, Number(rawMinute) || 0));
  const now = new Date();
  const next = new Date(now);
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

// 每天固定时刻自动清理孤儿图片文件；返回取消函数
function scheduleDailyPhotoPrune(db, dir, hhmm) {
  let timer = null;
  const tick = () => {
    try {
      const removed = pruneOrphanPhotos(db, dir);
      if (removed > 0) {
        console.log(`[图片清理] ${hhmm} 已清理 ${removed} 个无引用图片文件`);
      }
    } catch (err) {
      console.error('[图片清理] 失败：', err);
    }
    timer = setTimeout(tick, msUntilNextDaily(hhmm));
    timer.unref?.();
  };
  timer = setTimeout(tick, msUntilNextDaily(hhmm));
  timer.unref?.();
  return () => clearTimeout(timer);
}

function syncDayIndexFields(day, nextIndex) {
  const rawTitle = day?.title || '';
  const nextTitle = /^\s*第\s*\d+\s*天路线\s*$/.test(rawTitle)
    ? `第 ${nextIndex} 天路线`
    : rawTitle;
  const rawLabel = day?.date_label || '';
  const nextLabel = /^\s*Day\s*\d+/i.test(rawLabel)
    ? rawLabel.replace(/^\s*Day\s*\d+/i, `Day ${nextIndex}`)
    : rawLabel;
  return { nextTitle, nextLabel };
}

function runInTx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function makeUniqueSlug(db, rawTitle, rawCity) {
  const ascii = `${rawCity || ''}-${rawTitle || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  // 已知城市优先用拼音短链：/trip/chongqing，同城多本路书再追加序号
  const base = CITY_SLUGS[String(rawCity || '').trim()] || ascii || 'trip';
  const exists = (candidate) =>
    Boolean(db.prepare('SELECT 1 FROM trips WHERE slug = ?').get(candidate));
  if (!exists(base)) return base;
  for (let i = 2; i <= 12; i += 1) {
    if (!exists(`${base}-${i}`)) return `${base}-${i}`;
  }
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

export function syncDaySegments(db, tripId, dayId) {
  if (!dayId) return;
  const stops = db
    .prepare(
      'SELECT id, lng, lat FROM trip_stops WHERE trip_id = ? AND day_id = ? ORDER BY sort_order ASC, created_at ASC'
    )
    .all(tripId, dayId);

  const existing = db
    .prepare('SELECT * FROM route_segments WHERE trip_id = ? AND day_id = ?')
    .all(tripId, dayId);

  const prevMap = new Map();
  for (const seg of existing) {
    prevMap.set(`${seg.from_stop_id}::${seg.to_stop_id}`, seg);
  }

  db.prepare('DELETE FROM route_segments WHERE trip_id = ? AND day_id = ?').run(
    tripId,
    dayId
  );

  const now = new Date().toISOString();
  const insertSeg = db.prepare(`
    INSERT INTO route_segments (id, trip_id, day_id, from_stop_id, to_stop_id, travel_mode, distance_m, duration_sec, polyline_json, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (let i = 0; i < stops.length - 1; i += 1) {
    const from = stops[i];
    const to = stops[i + 1];
    const reused = prevMap.get(`${from.id}::${to.id}`);
    if (reused) {
      insertSeg.run(
        reused.id,
        tripId,
        dayId,
        from.id,
        to.id,
        reused.travel_mode,
        reused.distance_m,
        reused.duration_sec,
        reused.polyline_json,
        reused.source,
        reused.updated_at
      );
    } else {
      const est = estimateRouteSegment(from, to);
      insertSeg.run(
        crypto.randomUUID(),
        tripId,
        dayId,
        from.id,
        to.id,
        est.travel_mode,
        est.distance_m,
        est.duration_sec,
        est.polyline_json,
        est.source,
        now
      );
    }
  }
}

function serializeTripPayload(db, tripRow) {
  const days = db
    .prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index ASC')
    .all(tripRow.id);

  const stops = db
    .prepare(
      'SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY CASE WHEN day_id IS NULL THEN 1 ELSE 0 END, sort_order ASC, created_at ASC'
    )
    .all(tripRow.id);

  const photos = db
    .prepare(
      'SELECT * FROM stop_photos WHERE trip_id = ? ORDER BY is_cover DESC, sort_order ASC, created_at ASC'
    )
    .all(tripRow.id)
    .map((photo) => ({ ...photo, url: `/uploads/${photo.file_name}` }));

  const rawSegments = db
    .prepare('SELECT * FROM route_segments WHERE trip_id = ?')
    .all(tripRow.id);

  const segments = rawSegments.map((seg) => {
    let polyline = [];
    try {
      polyline = JSON.parse(seg.polyline_json);
    } catch {
      polyline = [];
    }
    return {
      id: seg.id,
      trip_id: seg.trip_id,
      day_id: seg.day_id,
      from_stop_id: seg.from_stop_id,
      to_stop_id: seg.to_stop_id,
      travel_mode: seg.travel_mode,
      distance_m: seg.distance_m,
      duration_sec: seg.duration_sec,
      polyline,
      source: seg.source,
      updated_at: seg.updated_at,
    };
  });

  const undoRows = db
    .prepare(
      'SELECT label FROM trip_snapshots WHERE trip_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
    )
    .all(tripRow.id);

  const dayStats = {};
  for (const day of days) {
    const dayStops = stops.filter((s) => s.day_id === day.id);
    const daySegs = segments.filter((s) => s.day_id === day.id);
    dayStats[day.id] = {
      stopCount: dayStops.length,
      stayMinutes: dayStops.reduce((acc, s) => acc + (s.stay_minutes || 0), 0),
      travelSeconds: daySegs.reduce((acc, s) => acc + (s.duration_sec || 0), 0),
      distanceMeters: daySegs.reduce((acc, s) => acc + (s.distance_m || 0), 0),
      budgetTotal: dayStops.reduce((acc, s) => acc + (s.cost_estimate || 0), 0),
    };
  }

  return {
    trip: {
      id: tripRow.id,
      slug: tripRow.slug,
      title: tripRow.title,
      city: tripRow.city,
      description: tripRow.description,
      forked_from: tripRow.forked_from,
      center_lng: tripRow.center_lng,
      center_lat: tripRow.center_lat,
      created_at: tripRow.created_at,
      updated_at: tripRow.updated_at,
    },
    days,
    stops,
    segments,
    photos,
    dayStats,
    wishlistCount: stops.filter((s) => s.day_id === null).length,
    undo: { count: undoRows.length, label: undoRows[0]?.label || null },
  };
}

function mapAmapPoiCategory(typeStr = '') {
  if (typeStr.includes('餐饮') || typeStr.includes('美食') || typeStr.includes('小吃')) {
    return 'food';
  }
  if (typeStr.includes('咖啡') || typeStr.includes('茶艺')) return 'cafe';
  if (typeStr.includes('住宿') || typeStr.includes('宾馆') || typeStr.includes('酒店')) {
    return 'hotel';
  }
  if (typeStr.includes('交通') || typeStr.includes('地铁') || typeStr.includes('机场') || typeStr.includes('火车站')) {
    return 'transport';
  }
  return 'scenic';
}

export function createApp(options = {}) {
  const dbPath = options.dbPath || path.resolve('data/travel.db');
  const amapKey = options.amapKey ?? process.env.AMAP_KEY ?? '';
  const amapJsCode = options.amapJsCode ?? process.env.AMAP_JSCODE ?? '';
  const amapWebKey = options.amapWebKey ?? process.env.AMAP_WEB_KEY ?? '';
  const distDir = options.distDir ?? path.resolve('dist');
  const uploadsDir = options.uploadsDir ?? path.resolve('data/uploads');

  const db = openDatabase(dbPath);
  seedIfEmpty(db);
  const tokenSecret = getOrCreateTokenSecret(db);
  pruneStaleSnapshots(db);
  pruneOrphanPhotos(db, uploadsDir);
  const stopPhotoPruneTimer = scheduleDailyPhotoPrune(
    db,
    uploadsDir,
    options.photoPruneAt || PHOTO_PRUNE_AT
  );

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // 站点图片静态服务（目录不存在时直接落到 404，不在启动时创建）
  app.use('/uploads', express.static(uploadsDir, { index: false, maxAge: '7d' }));
  app.use('/uploads', (_req, res) => res.status(404).json({ error: '图片不存在' }));

  // 高德 JS API 2.0 安全密钥反向代理（仅当服务端配置了 AMAP_JSCODE 时生效）
  app.use('/_AMapService', async (req, res) => {
    if (!amapJsCode) {
      return res.status(503).json({
        error: '服务端未配置 AMAP_JSCODE，请在 .env 配置或使用前端弹窗填写临时密钥。',
      });
    }
    try {
      const subPath = req.url.startsWith('/') ? req.url : `/${req.url}`;
      let base = 'https://restapi.amap.com';
      if (subPath.startsWith('/v4/map/styles')) {
        base = 'https://webapi.amap.com';
      } else if (subPath.startsWith('/v3/vectormap')) {
        base = 'https://fmap01.amap.com';
      }
      const sep = subPath.includes('?') ? '&' : '?';
      const targetUrl = `${base}${subPath}${sep}jscode=${encodeURIComponent(amapJsCode)}`;

      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: {
          'user-agent': req.get('user-agent') || 'lushu-travel-proxy',
        },
      });
      const contentType = upstream.headers.get('content-type');
      if (contentType) res.setHeader('content-type', contentType);
      const buf = Buffer.from(await upstream.arrayBuffer());
      return res.status(upstream.status).send(buf);
    } catch (err) {
      return res.status(502).json({ error: '高德代理转发失败', detail: String(err) });
    }
  });

  function requireTripAndEditAuth(req, res, next) {
    const trip = db.prepare('SELECT * FROM trips WHERE slug = ?').get(req.params.slug);
    if (!trip) {
      return res.status(404).json({ error: '未找到该行程' });
    }
    const authHeader = req.get('authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearer || req.get('x-edit-token') || '';
    const parsed = verifyEditToken(token, tokenSecret);
    if (!parsed || parsed.slug !== trip.slug) {
      return res.status(401).json({ error: '当前为只读模式，请先输入编辑暗号解锁' });
    }
    req.trip = trip;
    return next();
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, db: 'sqlite', engine: 'node:sqlite' });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      amapKey,
      hasServerJsCodeProxy: Boolean(amapJsCode),
      hasWebServiceKey: Boolean(amapWebKey),
      cityCenters: CITY_CENTERS,
      citySlugs: CITY_SLUGS,
    });
  });

  app.get('/api/trips', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT t.id, t.slug, t.title, t.city, t.description, t.forked_from, t.center_lng, t.center_lat, t.created_at, t.updated_at,
         (SELECT COUNT(*) FROM trip_days d WHERE d.trip_id = t.id) AS dayCount,
         (SELECT COUNT(*) FROM trip_stops s WHERE s.trip_id = t.id) AS stopCount,
         (SELECT p.file_name FROM stop_photos p WHERE p.trip_id = t.id
          ORDER BY p.is_cover DESC, p.sort_order ASC, p.created_at ASC LIMIT 1) AS coverFile
         FROM trips t
         ORDER BY t.updated_at DESC`
      )
      .all();
    // 路书封面：取该行程第一张站点封面图，未设置则为空
    const trips = rows.map(({ coverFile, ...row }) => ({
      ...row,
      cover_url: coverFile ? `/uploads/${coverFile}` : null,
    }));
    res.json({ trips });
  });

  app.post('/api/trips', (req, res) => {
    const title = String(req.body?.title || '').trim();
    const city = String(req.body?.city || '杭州').trim() || '杭州';
    const description = String(req.body?.description || '').trim();
    const passcode = String(req.body?.passcode || '6688').trim();
    const daysCount = Math.min(14, Math.max(1, Number(req.body?.daysCount || 2)));

    if (!title) {
      return res.status(400).json({ error: '行程标题不能为空' });
    }
    if (passcode.length < 2) {
      return res.status(400).json({ error: '编辑暗号至少需要 2 个字符' });
    }

    const fallbackCenter = CITY_CENTERS[city] || { lng: 120.1489, lat: 30.246 };
    const centerLng = Number.isFinite(Number(req.body?.center_lng))
      ? Number(req.body.center_lng)
      : fallbackCenter.lng;
    const centerLat = Number.isFinite(Number(req.body?.center_lat))
      ? Number(req.body.center_lat)
      : fallbackCenter.lat;

    const tripId = crypto.randomUUID();
    const slug = makeUniqueSlug(db, title, city);
    const now = new Date().toISOString();

    runInTx(db, () => {
      db.prepare(
        `INSERT INTO trips (id, slug, title, city, description, passcode_hash, forked_from, center_lng, center_lat, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
      ).run(
        tripId,
        slug,
        title,
        city,
        description,
        hashPasscode(passcode),
        centerLng,
        centerLat,
        now,
        now
      );

      const insertDay = db.prepare(
        `INSERT INTO trip_days (id, trip_id, day_index, title, date_label, summary, color)
         VALUES (?, ?, ?, ?, ?, '', ?)`
      );
      for (let i = 1; i <= daysCount; i += 1) {
        insertDay.run(
          crypto.randomUUID(),
          tripId,
          i,
          `第 ${i} 天路线`,
          `Day ${i}`,
          DAY_PALETTE[(i - 1) % DAY_PALETTE.length]
        );
      }
    });

    const tripRow = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const editToken = signEditToken({ slug, exp: expiresAt }, tokenSecret);

    return res.status(201).json({
      ...serializeTripPayload(db, tripRow),
      editToken,
      expiresAt,
    });
  });

  app.get('/api/trips/:slug', (req, res) => {
    const trip = db.prepare('SELECT * FROM trips WHERE slug = ?').get(req.params.slug);
    if (!trip) {
      return res.status(404).json({ error: '未找到该行程' });
    }
    return res.json(serializeTripPayload(db, trip));
  });

  app.post('/api/trips/:slug/unlock', (req, res) => {
    const trip = db.prepare('SELECT * FROM trips WHERE slug = ?').get(req.params.slug);
    if (!trip) {
      return res.status(404).json({ error: '未找到该行程' });
    }
    const passcode = String(req.body?.passcode || '').trim();
    if (!verifyPasscode(passcode, trip.passcode_hash)) {
      return res.status(401).json({ error: '编辑暗号不正确，请确认后再试' });
    }
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const editToken = signEditToken({ slug: trip.slug, exp: expiresAt }, tokenSecret);
    return res.json({ editToken, expiresAt });
  });

  app.patch('/api/trips/:slug', requireTripAndEditAuth, (req, res) => {
    const title =
      req.body?.title !== undefined ? String(req.body.title).trim() : req.trip.title;
    const city =
      req.body?.city !== undefined ? String(req.body.city).trim() : req.trip.city;
    const description =
      req.body?.description !== undefined
        ? String(req.body.description).trim()
        : req.trip.description;

    if (!title) {
      return res.status(400).json({ error: '行程标题不能为空' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE trips SET title = ?, city = ?, description = ?, updated_at = ? WHERE id = ?').run(
      title,
      city || req.trip.city,
      description,
      now,
      req.trip.id
    );
    clearSnapshots(db, req.trip.id);

    const updated = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, updated));
  });

  app.post('/api/trips/:slug/fork', (req, res) => {
    const sourceTrip = db.prepare('SELECT * FROM trips WHERE slug = ?').get(req.params.slug);
    if (!sourceTrip) {
      return res.status(404).json({ error: '未找到要复制的源行程' });
    }

    const newTitle =
      String(req.body?.title || '').trim() || `${sourceTrip.title}（我的副本）`;
    const newPasscode = String(req.body?.passcode || '6688').trim();
    if (newPasscode.length < 2) {
      return res.status(400).json({ error: '新行程的编辑暗号至少 2 个字符' });
    }

    const newTripId = crypto.randomUUID();
    const newSlug = makeUniqueSlug(db, newTitle, sourceTrip.city);
    const now = new Date().toISOString();

    runInTx(db, () => {
      db.prepare(
        `INSERT INTO trips (id, slug, title, city, description, passcode_hash, forked_from, center_lng, center_lat, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newTripId,
        newSlug,
        newTitle,
        sourceTrip.city,
        sourceTrip.description,
        hashPasscode(newPasscode),
        sourceTrip.slug,
        sourceTrip.center_lng,
        sourceTrip.center_lat,
        now,
        now
      );

      const oldDays = db
        .prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index ASC')
        .all(sourceTrip.id);
      const dayIdMap = new Map();
      const insertDay = db.prepare(
        `INSERT INTO trip_days (id, trip_id, day_index, title, date_label, summary, color)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const day of oldDays) {
        const nextDayId = crypto.randomUUID();
        dayIdMap.set(day.id, nextDayId);
        insertDay.run(
          nextDayId,
          newTripId,
          day.day_index,
          day.title,
          day.date_label,
          day.summary,
          day.color
        );
      }

      const oldStops = db
        .prepare('SELECT * FROM trip_stops WHERE trip_id = ?')
        .all(sourceTrip.id);
      const stopIdMap = new Map();
      const insertStop = db.prepare(
        `INSERT INTO trip_stops (id, trip_id, day_id, sort_order, poi_id, name, address, lng, lat, category, stay_minutes, closed_info, reservation_note, notes, cost_estimate, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const stop of oldStops) {
        const nextStopId = crypto.randomUUID();
        stopIdMap.set(stop.id, nextStopId);
        insertStop.run(
          nextStopId,
          newTripId,
          stop.day_id ? dayIdMap.get(stop.day_id) || null : null,
          stop.sort_order,
          stop.poi_id,
          stop.name,
          stop.address,
          stop.lng,
          stop.lat,
          stop.category,
          stop.stay_minutes,
          stop.closed_info,
          stop.reservation_note,
          stop.notes,
          stop.cost_estimate,
          now
        );
      }

      // 图片沿用同一份文件（fork 不复制磁盘文件，删除时按引用计数回收）
      const oldPhotos = db
        .prepare('SELECT * FROM stop_photos WHERE trip_id = ? ORDER BY sort_order ASC, created_at ASC')
        .all(sourceTrip.id);
      const insertPhoto = db.prepare(
        `INSERT INTO stop_photos (id, trip_id, stop_id, file_name, mime_type, byte_size, sort_order, is_cover, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const photo of oldPhotos) {
        const mappedStop = stopIdMap.get(photo.stop_id);
        if (mappedStop) {
          insertPhoto.run(
            crypto.randomUUID(),
            newTripId,
            mappedStop,
            photo.file_name,
            photo.mime_type,
            photo.byte_size,
            photo.sort_order,
            photo.is_cover,
            now
          );
        }
      }

      const oldSegs = db
        .prepare('SELECT * FROM route_segments WHERE trip_id = ?')
        .all(sourceTrip.id);
      const insertSeg = db.prepare(
        `INSERT INTO route_segments (id, trip_id, day_id, from_stop_id, to_stop_id, travel_mode, distance_m, duration_sec, polyline_json, source, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const seg of oldSegs) {
        const mappedDay = dayIdMap.get(seg.day_id);
        const mappedFrom = stopIdMap.get(seg.from_stop_id);
        const mappedTo = stopIdMap.get(seg.to_stop_id);
        if (mappedDay && mappedFrom && mappedTo) {
          insertSeg.run(
            crypto.randomUUID(),
            newTripId,
            mappedDay,
            mappedFrom,
            mappedTo,
            seg.travel_mode,
            seg.distance_m,
            seg.duration_sec,
            seg.polyline_json,
            seg.source,
            now
          );
        }
      }
    });

    const createdTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(newTripId);
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const editToken = signEditToken({ slug: newSlug, exp: expiresAt }, tokenSecret);

    return res.status(201).json({
      ...serializeTripPayload(db, createdTrip),
      editToken,
      expiresAt,
    });
  });

  app.post('/api/trips/:slug/days', requireTripAndEditAuth, (req, res) => {
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(day_index), 0) AS maxIdx FROM trip_days WHERE trip_id = ?')
      .get(req.trip.id);
    const nextIndex = (maxRow?.maxIdx || 0) + 1;
    const title = String(req.body?.title || `第 ${nextIndex} 天路线`).trim();
    const dateLabel = String(req.body?.date_label || `Day ${nextIndex}`).trim();
    const color =
      String(req.body?.color || '').trim() ||
      DAY_PALETTE[(nextIndex - 1) % DAY_PALETTE.length];
    const dayId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO trip_days (id, trip_id, day_index, title, date_label, summary, color)
       VALUES (?, ?, ?, ?, ?, '', ?)`
    ).run(dayId, req.trip.id, nextIndex, title, dateLabel, color);

    db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      req.trip.id
    );
    clearSnapshots(db, req.trip.id);

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.status(201).json(serializeTripPayload(db, trip));
  });

  app.post('/api/trips/:slug/days/reorder', requireTripAndEditAuth, (req, res) => {
    const orderedDayIds = Array.isArray(req.body?.orderedDayIds)
      ? req.body.orderedDayIds.map(String)
      : null;

    if (!orderedDayIds) {
      return res.status(400).json({ error: 'orderedDayIds 必须是数组' });
    }

    const dayRows = db
      .prepare('SELECT id, title, date_label FROM trip_days WHERE trip_id = ? ORDER BY day_index ASC')
      .all(req.trip.id);
    const existingIds = dayRows.map((row) => row.id);
    const dayById = new Map(dayRows.map((row) => [row.id, row]));
    const isSameSet =
      orderedDayIds.length === existingIds.length &&
      new Set(orderedDayIds).size === existingIds.length &&
      orderedDayIds.every((id) => existingIds.includes(id));

    if (!isSameSet) {
      return res.status(400).json({ error: '日程顺序无效，需包含该行程的全部日程' });
    }

    runInTx(db, () => {
      const updateDay = db.prepare(
        'UPDATE trip_days SET day_index = ?, title = ?, date_label = ? WHERE id = ? AND trip_id = ?'
      );
      orderedDayIds.forEach((dayId, idx) => {
        const nextIndex = idx + 1;
        const { nextTitle, nextLabel } = syncDayIndexFields(dayById.get(dayId), nextIndex);
        updateDay.run(nextIndex, nextTitle, nextLabel, dayId, req.trip.id);
      });

      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.trip.id
      );
      clearSnapshots(db, req.trip.id);
    });

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.patch('/api/trips/:slug/days/:dayId', requireTripAndEditAuth, (req, res) => {
    const day = db
      .prepare('SELECT * FROM trip_days WHERE id = ? AND trip_id = ?')
      .get(req.params.dayId, req.trip.id);
    if (!day) return res.status(404).json({ error: '未找到该日程' });

    const title = req.body?.title !== undefined ? String(req.body.title).trim() : day.title;
    const dateLabel =
      req.body?.date_label !== undefined ? String(req.body.date_label).trim() : day.date_label;
    const summary =
      req.body?.summary !== undefined ? String(req.body.summary).trim() : day.summary;
    const color = req.body?.color !== undefined ? String(req.body.color).trim() : day.color;

    db.prepare(
      'UPDATE trip_days SET title = ?, date_label = ?, summary = ?, color = ? WHERE id = ?'
    ).run(title || `第 ${day.day_index} 天路线`, dateLabel, summary, color || day.color, day.id);

    db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      req.trip.id
    );
    clearSnapshots(db, req.trip.id);

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.delete('/api/trips/:slug/days/:dayId', requireTripAndEditAuth, (req, res) => {
    const day = db
      .prepare('SELECT * FROM trip_days WHERE id = ? AND trip_id = ?')
      .get(req.params.dayId, req.trip.id);
    if (!day) return res.status(404).json({ error: '未找到该日程' });

    let snapshotId = '';
    runInTx(db, () => {
      snapshotId = captureSnapshot(db, req.trip.id, `删除日程「${day.title}」`);

      // 将这一天里的站点安全退回「备选池」，不丢数据
      db.prepare('UPDATE trip_stops SET day_id = NULL WHERE trip_id = ? AND day_id = ?').run(
        req.trip.id,
        day.id
      );
      db.prepare('DELETE FROM trip_days WHERE id = ?').run(day.id);

      const remaining = db
        .prepare('SELECT id, title, date_label FROM trip_days WHERE trip_id = ? ORDER BY day_index ASC')
        .all(req.trip.id);
      const updateIdx = db.prepare(
        'UPDATE trip_days SET day_index = ?, title = ?, date_label = ? WHERE id = ?'
      );
      remaining.forEach((row, idx) => {
        const nextIndex = idx + 1;
        const { nextTitle, nextLabel } = syncDayIndexFields(row, nextIndex);
        updateIdx.run(nextIndex, nextTitle, nextLabel, row.id);
      });

      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.trip.id
      );

      sealSnapshot(db, snapshotId, req.trip.id);
    });

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.post('/api/trips/:slug/stops', requireTripAndEditAuth, (req, res) => {
    const name = String(req.body?.name || '').trim();
    const lng = Number(req.body?.lng);
    const lat = Number(req.body?.lat);
    const dayId = req.body?.day_id ? String(req.body.day_id) : null;
    const category = VALID_CATEGORIES.has(req.body?.category)
      ? req.body.category
      : 'scenic';

    if (!name) return res.status(400).json({ error: '地点名称不能为空' });
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return res.status(400).json({ error: '经纬度坐标格式无效' });
    }
    if (dayId) {
      const validDay = db
        .prepare('SELECT id FROM trip_days WHERE id = ? AND trip_id = ?')
        .get(dayId, req.trip.id);
      if (!validDay) return res.status(400).json({ error: '目标日程不存在' });
    }

    const stopId = crypto.randomUUID();
    const now = new Date().toISOString();

    runInTx(db, () => {
      const maxSortRow = dayId
        ? db
            .prepare(
              'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM trip_stops WHERE trip_id = ? AND day_id = ?'
            )
            .get(req.trip.id, dayId)
        : db
            .prepare(
              'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM trip_stops WHERE trip_id = ? AND day_id IS NULL'
            )
            .get(req.trip.id);

      const nextOrder = (maxSortRow?.maxOrder ?? -1) + 1;

      db.prepare(
        `INSERT INTO trip_stops (id, trip_id, day_id, sort_order, poi_id, name, address, lng, lat, category, stay_minutes, closed_info, reservation_note, notes, cost_estimate, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        stopId,
        req.trip.id,
        dayId,
        nextOrder,
        String(req.body?.poi_id || '').trim(),
        name,
        String(req.body?.address || '').trim(),
        lng,
        lat,
        category,
        Math.max(0, Math.round(Number(req.body?.stay_minutes ?? 0) || 0)),
        String(req.body?.closed_info || '').trim(),
        String(req.body?.reservation_note || '').trim(),
        String(req.body?.notes || '').trim(),
        Math.max(0, Math.round(Number(req.body?.cost_estimate ?? 0) || 0)),
        now
      );

      if (dayId) {
        syncDaySegments(db, req.trip.id, dayId);
      }

      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(now, req.trip.id);
      clearSnapshots(db, req.trip.id);
    });

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.status(201).json({
      createdStopId: stopId,
      ...serializeTripPayload(db, trip),
    });
  });

  app.patch('/api/trips/:slug/stops/:stopId', requireTripAndEditAuth, (req, res) => {
    const existing = db
      .prepare('SELECT * FROM trip_stops WHERE id = ? AND trip_id = ?')
      .get(req.params.stopId, req.trip.id);
    if (!existing) return res.status(404).json({ error: '未找到该地点' });

    const nextName =
      req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (!nextName) return res.status(400).json({ error: '地点名称不能为空' });

    let nextDayId = existing.day_id;
    let dayChanged = false;
    if (req.body?.day_id !== undefined) {
      const incoming = req.body.day_id ? String(req.body.day_id) : null;
      if (incoming) {
        const validDay = db
          .prepare('SELECT id FROM trip_days WHERE id = ? AND trip_id = ?')
          .get(incoming, req.trip.id);
        if (!validDay) return res.status(400).json({ error: '目标日程不存在' });
      }
      dayChanged = incoming !== existing.day_id;
      nextDayId = incoming;
    }

    const nextCategory =
      req.body?.category !== undefined && VALID_CATEGORIES.has(req.body.category)
        ? req.body.category
        : existing.category;

    const nextLng =
      req.body?.lng !== undefined && Number.isFinite(Number(req.body.lng))
        ? Number(req.body.lng)
        : existing.lng;
    const nextLat =
      req.body?.lat !== undefined && Number.isFinite(Number(req.body.lat))
        ? Number(req.body.lat)
        : existing.lat;
    const coordsChanged = nextLng !== existing.lng || nextLat !== existing.lat;

    const now = new Date().toISOString();

    runInTx(db, () => {
      let nextOrder = existing.sort_order;
      if (dayChanged) {
        const maxSortRow = nextDayId
          ? db
              .prepare(
                'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM trip_stops WHERE trip_id = ? AND day_id = ?'
              )
              .get(req.trip.id, nextDayId)
          : db
              .prepare(
                'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM trip_stops WHERE trip_id = ? AND day_id IS NULL'
              )
              .get(req.trip.id);
        nextOrder = (maxSortRow?.maxOrder ?? -1) + 1;
      }

      db.prepare(
        `UPDATE trip_stops
         SET day_id = ?, sort_order = ?, name = ?, address = ?, lng = ?, lat = ?,
             category = ?, stay_minutes = ?, closed_info = ?, reservation_note = ?, notes = ?, cost_estimate = ?
         WHERE id = ?`
      ).run(
        nextDayId,
        nextOrder,
        nextName,
        req.body?.address !== undefined ? String(req.body.address).trim() : existing.address,
        nextLng,
        nextLat,
        nextCategory,
        req.body?.stay_minutes !== undefined
          ? Math.max(0, Math.round(Number(req.body.stay_minutes) || 0))
          : existing.stay_minutes,
        req.body?.closed_info !== undefined
          ? String(req.body.closed_info).trim()
          : existing.closed_info,
        req.body?.reservation_note !== undefined
          ? String(req.body.reservation_note).trim()
          : existing.reservation_note,
        req.body?.notes !== undefined ? String(req.body.notes).trim() : existing.notes,
        req.body?.cost_estimate !== undefined
          ? Math.max(0, Math.round(Number(req.body.cost_estimate) || 0))
          : existing.cost_estimate,
        existing.id
      );

      if (coordsChanged) {
        db.prepare(
          'DELETE FROM route_segments WHERE trip_id = ? AND (from_stop_id = ? OR to_stop_id = ?)'
        ).run(req.trip.id, existing.id, existing.id);
      }

      if (existing.day_id && (dayChanged || coordsChanged)) {
        syncDaySegments(db, req.trip.id, existing.day_id);
      }
      if (nextDayId && (dayChanged || coordsChanged)) {
        syncDaySegments(db, req.trip.id, nextDayId);
      }

      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(now, req.trip.id);
      clearSnapshots(db, req.trip.id);
    });

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.delete('/api/trips/:slug/stops/:stopId', requireTripAndEditAuth, (req, res) => {
    const existing = db
      .prepare('SELECT * FROM trip_stops WHERE id = ? AND trip_id = ?')
      .get(req.params.stopId, req.trip.id);
    if (!existing) return res.status(404).json({ error: '未找到该地点' });

    let snapshotId = '';
    runInTx(db, () => {
      snapshotId = captureSnapshot(db, req.trip.id, `删除地点「${existing.name}」`);

      db.prepare('DELETE FROM trip_stops WHERE id = ?').run(existing.id);
      if (existing.day_id) {
        syncDaySegments(db, req.trip.id, existing.day_id);
      }
      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.trip.id
      );

      sealSnapshot(db, snapshotId, req.trip.id);
    });

    pruneOrphanPhotos(db, uploadsDir);

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.post(
    '/api/trips/:slug/stops/:stopId/photos',
    requireTripAndEditAuth,
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }),
    (req, res) => {
      const stop = db
        .prepare('SELECT id FROM trip_stops WHERE id = ? AND trip_id = ?')
        .get(req.params.stopId, req.trip.id);
      if (!stop) return res.status(404).json({ error: '未找到该地点' });

      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buf || buf.length === 0) {
        return res.status(400).json({ error: '请上传图片文件' });
      }
      const ext = detectImageExt(buf);
      if (!ext) {
        return res.status(400).json({ error: '仅支持 JPEG / PNG / WebP 图片' });
      }

      const countRow = db
        .prepare('SELECT COUNT(*) AS total FROM stop_photos WHERE stop_id = ?')
        .get(stop.id);
      if ((countRow?.total || 0) >= MAX_PHOTOS_PER_STOP) {
        return res
          .status(400)
          .json({ error: `每个地点最多 ${MAX_PHOTOS_PER_STOP} 张图片` });
      }

      const photoId = crypto.randomUUID();
      const fileName = `${crypto.randomUUID()}.${ext}`;
      const filePath = path.join(uploadsDir, fileName);
      const now = new Date().toISOString();

      fs.mkdirSync(uploadsDir, { recursive: true });
      fs.writeFileSync(filePath, buf);

      try {
        runInTx(db, () => {
          const maxRow = db
            .prepare('SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM stop_photos WHERE stop_id = ?')
            .get(stop.id);
          const nextOrder = (maxRow?.maxOrder ?? -1) + 1;
          // 该地点的第一张图自动成为封面
          const isCover = nextOrder === 0 ? 1 : 0;

          db.prepare(
            `INSERT INTO stop_photos (id, trip_id, stop_id, file_name, mime_type, byte_size, sort_order, is_cover, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            photoId,
            req.trip.id,
            stop.id,
            fileName,
            PHOTO_MIME_BY_EXT[ext],
            buf.length,
            nextOrder,
            isCover,
            now
          );

          db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(now, req.trip.id);
          clearSnapshots(db, req.trip.id);
        });
      } catch (err) {
        fs.rmSync(filePath, { force: true });
        throw err;
      }

      const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
      return res.status(201).json({
        createdPhotoId: photoId,
        ...serializeTripPayload(db, trip),
      });
    }
  );

  app.patch(
    '/api/trips/:slug/stops/:stopId/photos/:photoId',
    requireTripAndEditAuth,
    (req, res) => {
      const photo = db
        .prepare('SELECT * FROM stop_photos WHERE id = ? AND stop_id = ? AND trip_id = ?')
        .get(req.params.photoId, req.params.stopId, req.trip.id);
      if (!photo) return res.status(404).json({ error: '未找到该图片' });

      runInTx(db, () => {
        db.prepare('UPDATE stop_photos SET is_cover = 0 WHERE stop_id = ?').run(photo.stop_id);
        db.prepare('UPDATE stop_photos SET is_cover = 1 WHERE id = ?').run(photo.id);
        db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          req.trip.id
        );
        clearSnapshots(db, req.trip.id);
      });

      const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
      return res.json(serializeTripPayload(db, trip));
    }
  );

  app.delete(
    '/api/trips/:slug/stops/:stopId/photos/:photoId',
    requireTripAndEditAuth,
    (req, res) => {
      const photo = db
        .prepare('SELECT * FROM stop_photos WHERE id = ? AND stop_id = ? AND trip_id = ?')
        .get(req.params.photoId, req.params.stopId, req.trip.id);
      if (!photo) return res.status(404).json({ error: '未找到该图片' });

      let snapshotId = '';
      runInTx(db, () => {
        snapshotId = captureSnapshot(db, req.trip.id, '删除图片');

        db.prepare('DELETE FROM stop_photos WHERE id = ?').run(photo.id);
        if (photo.is_cover) {
          // 封面被删时，把剩余最早的一张接任封面
          const next = db
            .prepare(
              'SELECT id FROM stop_photos WHERE stop_id = ? ORDER BY sort_order ASC, created_at ASC LIMIT 1'
            )
            .get(photo.stop_id);
          if (next) db.prepare('UPDATE stop_photos SET is_cover = 1 WHERE id = ?').run(next.id);
        }
        db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          req.trip.id
        );

        sealSnapshot(db, snapshotId, req.trip.id);
      });

      // 文件先保留（撤销窗口内可恢复），孤儿文件由 pruneOrphanPhotos 宽限期后清理
      pruneOrphanPhotos(db, uploadsDir);

      const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
      return res.json(serializeTripPayload(db, trip));
    }
  );

  app.post('/api/trips/:slug/undo', requireTripAndEditAuth, (req, res) => {
    const snapshot = db
      .prepare(
        'SELECT * FROM trip_snapshots WHERE trip_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
      )
      .get(req.trip.id);
    if (!snapshot) return res.status(404).json({ error: '没有可撤销的操作' });

    const diverged = tripStateFingerprint(db, req.trip.id) !== snapshot.after_hash;
    if (diverged && !req.body?.force) {
      return res.status(409).json({
        error: '撤销会丢弃这次删除之后的其他修改',
        needsConfirm: true,
        label: snapshot.label,
      });
    }

    runInTx(db, () => {
      restoreSnapshot(db, req.trip.id, snapshot.payload_json);
      db.prepare('DELETE FROM trip_snapshots WHERE id = ?').run(snapshot.id);
      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.trip.id
      );
    });

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json({
      restoredLabel: snapshot.label,
      ...serializeTripPayload(db, trip),
    });
  });

  app.post('/api/trips/:slug/reorder', requireTripAndEditAuth, (req, res) => {
    const dayId = req.body?.day_id ? String(req.body.day_id) : null;
    const orderedStopIds = Array.isArray(req.body?.orderedStopIds)
      ? req.body.orderedStopIds.map(String)
      : null;

    if (!orderedStopIds) {
      return res.status(400).json({ error: 'orderedStopIds 必须是数组' });
    }
    if (dayId) {
      const validDay = db
        .prepare('SELECT id FROM trip_days WHERE id = ? AND trip_id = ?')
        .get(dayId, req.trip.id);
      if (!validDay) return res.status(400).json({ error: '目标日程不存在' });
    }

    runInTx(db, () => {
      const touchedDays = new Set();
      if (dayId) touchedDays.add(dayId);

      const getStop = db.prepare('SELECT id, day_id FROM trip_stops WHERE id = ? AND trip_id = ?');
      const updateOrder = db.prepare(
        'UPDATE trip_stops SET day_id = ?, sort_order = ? WHERE id = ? AND trip_id = ?'
      );

      orderedStopIds.forEach((stopId, idx) => {
        const row = getStop.get(stopId, req.trip.id);
        if (row) {
          if (row.day_id) touchedDays.add(row.day_id);
          updateOrder.run(dayId, idx, stopId, req.trip.id);
        }
      });

      for (const touchedDayId of touchedDays) {
        syncDaySegments(db, req.trip.id, touchedDayId);
      }

      db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.trip.id
      );
      clearSnapshots(db, req.trip.id);
    });

    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.patch('/api/trips/:slug/segments/:segmentId', requireTripAndEditAuth, (req, res) => {
    const seg = db
      .prepare('SELECT * FROM route_segments WHERE id = ? AND trip_id = ?')
      .get(req.params.segmentId, req.trip.id);
    if (!seg) return res.status(404).json({ error: '未找到该路段' });

    const mode =
      req.body?.travel_mode && VALID_MODES.has(req.body.travel_mode)
        ? req.body.travel_mode
        : seg.travel_mode;

    const now = new Date().toISOString();

    if (
      Array.isArray(req.body?.polyline) &&
      req.body.polyline.length >= 2 &&
      Number.isFinite(Number(req.body?.distance_m)) &&
      Number.isFinite(Number(req.body?.duration_sec))
    ) {
      db.prepare(
        `UPDATE route_segments
         SET travel_mode = ?, distance_m = ?, duration_sec = ?, polyline_json = ?, source = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        mode,
        Math.max(0, Math.round(Number(req.body.distance_m))),
        Math.max(0, Math.round(Number(req.body.duration_sec))),
        JSON.stringify(req.body.polyline),
        req.body.source === 'amap' ? 'amap' : 'estimated',
        now,
        seg.id
      );
    } else {
      const fromStop = db.prepare('SELECT * FROM trip_stops WHERE id = ?').get(seg.from_stop_id);
      const toStop = db.prepare('SELECT * FROM trip_stops WHERE id = ?').get(seg.to_stop_id);
      const est = estimateRouteSegment(fromStop, toStop, mode);
      db.prepare(
        `UPDATE route_segments
         SET travel_mode = ?, distance_m = ?, duration_sec = ?, polyline_json = ?, source = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        est.travel_mode,
        est.distance_m,
        est.duration_sec,
        est.polyline_json,
        est.source,
        now,
        seg.id
      );
    }

    db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(now, req.trip.id);
    clearSnapshots(db, req.trip.id);
    const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.trip.id);
    return res.json(serializeTripPayload(db, trip));
  });

  app.get('/api/poi/search', async (req, res) => {
    const q = String(req.query?.q || '').trim();
    const city = String(req.query?.city || '').trim();

    if (!q) {
      const seeded = BUILT_IN_POIS.filter((p) => !city || p.city === city).slice(0, 8);
      return res.json({ results: seeded, cached: false, source: 'builtin' });
    }

    const cacheKey = `${city.toLowerCase()}::${q.toLowerCase()}`;
    const cachedRow = db
      .prepare('SELECT results_json, updated_at FROM poi_search_cache WHERE cache_key = ?')
      .get(cacheKey);
    if (cachedRow) {
      try {
        const ageMs = Date.now() - Date.parse(cachedRow.updated_at);
        if (ageMs < 7 * 24 * 60 * 60 * 1000) {
          return res.json({
            results: JSON.parse(cachedRow.results_json),
            cached: true,
            source: 'sqlite-cache',
          });
        }
      } catch {
        // ignore stale parse
      }
    }

    if (amapWebKey) {
      try {
        const url = new URL('https://restapi.amap.com/v3/place/text');
        url.searchParams.set('key', amapWebKey);
        url.searchParams.set('keywords', q);
        if (city) url.searchParams.set('city', city);
        url.searchParams.set('offset', '12');
        url.searchParams.set('page', '1');
        url.searchParams.set('extensions', 'base');

        const resp = await fetch(url);
        const data = await resp.json();
        if (data.status === '1' && Array.isArray(data.pois)) {
          const results = data.pois
            .map((poi) => {
              const [lngStr, latStr] = String(poi.location || '').split(',');
              const lng = Number(lngStr);
              const lat = Number(latStr);
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
              return {
                poi_id: String(poi.id || ''),
                city: poi.cityname || city,
                name: String(poi.name || ''),
                address: [poi.pname, poi.cityname, poi.adname, poi.address]
                  .filter(Boolean)
                  .join(' · '),
                lng,
                lat,
                category: mapAmapPoiCategory(poi.type || ''),
                stay_minutes: 60,
                closed_info: '',
                reservation_note: '',
                notes: poi.type ? `分类：${poi.type}` : '',
              };
            })
            .filter(Boolean);

          db.prepare(
            `INSERT INTO poi_search_cache (cache_key, results_json, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(cache_key) DO UPDATE SET results_json = excluded.results_json, updated_at = excluded.updated_at`
          ).run(cacheKey, JSON.stringify(results), new Date().toISOString());

          return res.json({ results, cached: false, source: 'amap-web' });
        }
      } catch {
        // Fallback smoothly to built-in POIs on network issues
      }
    }

    const qLower = q.toLowerCase();
    const matched = BUILT_IN_POIS.filter((p) => {
      const hay = `${p.city} ${p.name} ${p.address} ${p.notes} ${p.category}`.toLowerCase();
      return hay.includes(qLower);
    }).sort((a, b) => {
      const aCity = city && a.city === city ? 0 : 1;
      const bCity = city && b.city === city ? 0 : 1;
      return aCity - bCity;
    });

    return res.json({
      results: matched.slice(0, 10),
      cached: false,
      source: 'builtin',
    });
  });

  app.post('/api/poi/cache', (req, res) => {
    const q = String(req.body?.q || '').trim();
    const city = String(req.body?.city || '').trim();
    const results = Array.isArray(req.body?.results) ? req.body.results : null;
    if (!q || !results) {
      return res.status(400).json({ error: 'Invalid cache payload' });
    }
    const cacheKey = `${city.toLowerCase()}::${q.toLowerCase()}`;
    db.prepare(
      `INSERT INTO poi_search_cache (cache_key, results_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET results_json = excluded.results_json, updated_at = excluded.updated_at`
    ).run(cacheKey, JSON.stringify(results.slice(0, 12)), new Date().toISOString());
    return res.json({ ok: true });
  });

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/_AMapService') ||
        req.path.startsWith('/uploads')
      ) {
        return next();
      }
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return {
    app,
    db,
    close: () => {
      stopPhotoPruneTimer();
      db.close();
    },
  };
}
