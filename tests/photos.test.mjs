import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.mjs';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x20)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 0x11),
]);
const NOT_AN_IMAGE = Buffer.from('this is definitely not an image');
const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;

function request(baseUrl, method, urlPath, body, headers = {}) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const req = http.request(new URL(urlPath, baseUrl), { method, headers }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const text = buffer.toString('utf8');
      let parsed = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      resolve({ status: res.statusCode, body: parsed, buffer });
    });
  });
  req.on('error', reject);
  if (body !== undefined && body !== null) req.write(body);
  req.end();
  return promise;
}

function postJson(baseUrl, urlPath, payload, headers = {}) {
  return request(baseUrl, 'POST', urlPath, JSON.stringify(payload), {
    'content-type': 'application/json',
    ...headers,
  });
}

let server;
let baseUrl;
let closeDb;
let uploadsDir;

async function createTrip(name, daysCount = 1) {
  const created = await postJson(baseUrl, '/api/trips', {
    title: `测试行程-${name}`,
    city: '重庆',
    daysCount,
    passcode: '1234',
  });
  assert.equal(created.status, 201);
  return {
    slug: created.body.trip.slug,
    token: created.body.editToken,
    days: created.body.days,
  };
}

async function addStop(slug, token, payload) {
  const res = await postJson(baseUrl, `/api/trips/${slug}/stops`, payload, {
    'x-edit-token': token,
  });
  assert.equal(res.status, 201);
  return res.body;
}

async function createTripWithStop(name) {
  const trip = await createTrip(name);
  const body = await addStop(trip.slug, trip.token, {
    day_id: trip.days[0].id,
    name,
    lng: 106.5716,
    lat: 29.5547,
  });
  return { slug: trip.slug, token: trip.token, dayId: trip.days[0].id, stopId: body.createdStopId };
}

function uploadPhoto(slug, stopId, token, buffer, contentType = 'image/jpeg') {
  return request(
    baseUrl,
    'POST',
    `/api/trips/${slug}/stops/${stopId}/photos`,
    buffer,
    token
      ? { 'content-type': contentType, 'x-edit-token': token }
      : { 'content-type': contentType }
  );
}

const authed = (token) => ({ 'x-edit-token': token });

before(async () => {
  uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lushu-uploads-'));
  const instance = createApp({ dbPath: ':memory:', uploadsDir });
  closeDb = instance.close;
  await new Promise((resolve) => {
    server = instance.app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  closeDb();
  fs.rmSync(uploadsDir, { recursive: true, force: true });
});

describe('Stop photos (disk uploads + SQLite metadata)', () => {
  it('uploads a photo, serves it statically, and makes the first one the cover', async () => {
    const { slug, token, stopId } = await createTripWithStop('十八梯');

    const uploaded = await uploadPhoto(slug, stopId, token, JPEG);
    assert.equal(uploaded.status, 201);
    assert.ok(uploaded.body.createdPhotoId);

    const photos = uploaded.body.photos.filter((p) => p.stop_id === stopId);
    assert.equal(photos.length, 1);
    assert.equal(photos[0].is_cover, 1);
    assert.equal(photos[0].mime_type, 'image/jpeg');
    assert.equal(photos[0].byte_size, JPEG.length);
    assert.match(photos[0].url, /^\/uploads\/[0-9a-f-]+\.jpg$/);

    const served = await request(baseUrl, 'GET', photos[0].url);
    assert.equal(served.status, 200);
    assert.deepEqual(served.buffer, JPEG);

    const listed = await request(baseUrl, 'GET', `/api/trips/${slug}`);
    assert.equal(listed.body.photos.length, 1);
  });

  it('rejects unauthenticated uploads, non-image payloads, and unknown stops', async () => {
    const { slug, token, stopId } = await createTripWithStop('洪崖洞');
    const filesBefore = fs.readdirSync(uploadsDir).length;

    const noToken = await uploadPhoto(slug, stopId, '', JPEG);
    assert.equal(noToken.status, 401);

    const badPayload = await uploadPhoto(slug, stopId, token, NOT_AN_IMAGE, 'image/jpeg');
    assert.equal(badPayload.status, 400);
    assert.match(badPayload.body.error, /JPEG/);

    const unknownStop = await uploadPhoto(slug, 'no-such-stop', token, JPEG);
    assert.equal(unknownStop.status, 404);

    assert.equal(
      fs.readdirSync(uploadsDir).length,
      filesBefore,
      '被拒绝的上传不应留下文件'
    );
  });

  it('accepts PNG and caps a stop at 9 photos', async () => {
    const { slug, token, stopId } = await createTripWithStop('李子坝');

    const png = await uploadPhoto(slug, stopId, token, PNG, 'image/png');
    assert.equal(png.status, 201);
    assert.equal(
      png.body.photos.find((p) => p.id === png.body.createdPhotoId).mime_type,
      'image/png'
    );

    for (let i = 0; i < 8; i += 1) {
      const res = await uploadPhoto(slug, stopId, token, JPEG);
      assert.equal(res.status, 201);
    }

    const overflow = await uploadPhoto(slug, stopId, token, JPEG);
    assert.equal(overflow.status, 400);
    assert.match(overflow.body.error, /最多 9 张/);
  });

  it('switches the cover and hands it over when the cover is deleted', async () => {
    const { slug, token, stopId } = await createTripWithStop('长江索道');

    const first = await uploadPhoto(slug, stopId, token, JPEG);
    const second = await uploadPhoto(slug, stopId, token, JPEG);
    assert.equal(first.body.photos.find((p) => p.id === first.body.createdPhotoId).is_cover, 1);

    const promoted = await request(
      baseUrl,
      'PATCH',
      `/api/trips/${slug}/stops/${stopId}/photos/${second.body.createdPhotoId}`,
      null,
      authed(token)
    );
    assert.equal(promoted.status, 200);
    assert.equal(promoted.body.photos[0].id, second.body.createdPhotoId);
    assert.equal(promoted.body.photos[0].is_cover, 1);

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}/photos/${second.body.createdPhotoId}`,
      null,
      authed(token)
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.photos.length, 1);
    assert.equal(deleted.body.photos[0].is_cover, 1, '封面被删后剩余最早的一张接任');
  });

  it('keeps deleted files during the grace window, then prunes them', async () => {
    const { slug, token, stopId } = await createTripWithStop('磁器口');

    const first = await uploadPhoto(slug, stopId, token, JPEG);
    const second = await uploadPhoto(slug, stopId, token, JPEG);
    const orphan = first.body.photos.find((p) => p.id === first.body.createdPhotoId).file_name;

    await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}/photos/${first.body.createdPhotoId}`,
      null,
      authed(token)
    );
    assert.equal(fs.existsSync(path.join(uploadsDir, orphan)), true, '宽限期内文件保留');
    assert.equal((await request(baseUrl, 'GET', `/uploads/${orphan}`)).status, 200);

    const old = new Date(Date.now() - EIGHT_DAYS_MS);
    fs.utimesSync(path.join(uploadsDir, orphan), old, old);

    // 再删一张触发清理：超过 7 天且无人引用的孤儿文件被删除
    await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}/photos/${second.body.createdPhotoId}`,
      null,
      authed(token)
    );
    assert.equal(fs.existsSync(path.join(uploadsDir, orphan)), false);
    assert.equal((await request(baseUrl, 'GET', `/uploads/${orphan}`)).status, 404);
  });

  it('fork shares the file and deleting the source photo keeps the fork working', async () => {
    const { slug, token, stopId } = await createTripWithStop('罗汉寺');

    const uploaded = await uploadPhoto(slug, stopId, token, JPEG);
    const fileName = uploaded.body.photos[0].file_name;

    const forked = await postJson(baseUrl, `/api/trips/${slug}/fork`, {
      title: '副本',
      passcode: '5678',
    });
    assert.equal(forked.status, 201);
    assert.equal(forked.body.photos.length, 1);
    assert.equal(forked.body.photos[0].file_name, fileName);
    assert.notEqual(forked.body.photos[0].stop_id, stopId);

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}/photos/${uploaded.body.createdPhotoId}`,
      null,
      authed(token)
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.photos.length, 0);
    assert.equal(fs.existsSync(path.join(uploadsDir, fileName)), true, 'fork 仍在引用该文件');

    const stillServed = await request(baseUrl, 'GET', `/uploads/${fileName}`);
    assert.equal(stillServed.status, 200);
  });
});

describe('Undo (delete-only snapshots)', () => {
  it('restores a deleted stop together with its segments and original ids', async () => {
    const trip = await createTrip('撤销站点');
    const first = await addStop(trip.slug, trip.token, {
      day_id: trip.days[0].id,
      name: '山城步道',
      lng: 106.5698,
      lat: 29.5505,
    });
    const second = await addStop(trip.slug, trip.token, {
      day_id: trip.days[0].id,
      name: '十八梯',
      lng: 106.573,
      lat: 29.551,
    });
    assert.equal(second.segments.length, 1);
    const segmentId = second.segments[0].id;

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${trip.slug}/stops/${second.createdStopId}`,
      null,
      authed(trip.token)
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.stops.length, 1);
    assert.equal(deleted.body.segments.length, 0);
    assert.equal(deleted.body.undo.count, 1);
    assert.equal(deleted.body.undo.label, '删除地点「十八梯」');

    const undone = await postJson(baseUrl, `/api/trips/${trip.slug}/undo`, {}, authed(trip.token));
    assert.equal(undone.status, 200);
    assert.equal(undone.body.restoredLabel, '删除地点「十八梯」');
    assert.equal(undone.body.stops.length, 2);
    assert.equal(undone.body.stops[1].id, second.createdStopId);
    assert.equal(undone.body.segments.length, 1);
    assert.equal(undone.body.segments[0].id, segmentId);
    assert.equal(undone.body.undo.count, 0);
    assert.equal(first.createdStopId !== second.createdStopId, true);
  });

  it('restores a deleted day and puts its stops back into it', async () => {
    const trip = await createTrip('撤销日程', 2);
    const dayId = trip.days[0].id;
    const stop = await addStop(trip.slug, trip.token, {
      day_id: dayId,
      name: '解放碑',
      lng: 106.5771,
      lat: 29.5579,
    });

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${trip.slug}/days/${dayId}`,
      null,
      authed(trip.token)
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.days.length, 1);
    assert.equal(deleted.body.stops.find((s) => s.id === stop.createdStopId).day_id, null);
    assert.equal(deleted.body.undo.label, '删除日程「第 1 天路线」');

    const undone = await postJson(baseUrl, `/api/trips/${trip.slug}/undo`, {}, authed(trip.token));
    assert.equal(undone.status, 200);
    assert.equal(undone.body.days.length, 2);
    assert.equal(undone.body.days[0].id, dayId);
    assert.equal(undone.body.days[0].day_index, 1);
    assert.equal(undone.body.stops.find((s) => s.id === stop.createdStopId).day_id, dayId);
  });

  it('restores a deleted photo and its file', async () => {
    const { slug, token, stopId } = await createTripWithStop('白象居');
    const uploaded = await uploadPhoto(slug, stopId, token, JPEG);
    const photoId = uploaded.body.createdPhotoId;
    const fileName = uploaded.body.photos[0].file_name;

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}/photos/${photoId}`,
      null,
      authed(token)
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.photos.length, 0);
    assert.equal(fs.existsSync(path.join(uploadsDir, fileName)), true);

    const undone = await postJson(baseUrl, `/api/trips/${slug}/undo`, {}, authed(token));
    assert.equal(undone.status, 200);
    assert.equal(undone.body.photos.length, 1);
    assert.equal(undone.body.photos[0].id, photoId);
    assert.equal((await request(baseUrl, 'GET', `/uploads/${fileName}`)).status, 200);
  });

  it('keeps stop photos recoverable after the stop is deleted', async () => {
    const { slug, token, stopId } = await createTripWithStop('九尺坎');
    const uploaded = await uploadPhoto(slug, stopId, token, JPEG);
    const fileName = uploaded.body.photos[0].file_name;

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}`,
      null,
      authed(token)
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.stops.length, 0);
    assert.equal(deleted.body.photos.length, 0);
    assert.equal(fs.existsSync(path.join(uploadsDir, fileName)), true);

    const undone = await postJson(baseUrl, `/api/trips/${slug}/undo`, {}, authed(token));
    assert.equal(undone.status, 200);
    assert.equal(undone.body.stops.length, 1);
    assert.equal(undone.body.photos.length, 1);
  });

  it('requires an edit token and reports when there is nothing to undo', async () => {
    const { slug, token } = await createTripWithStop('洪崖洞');

    const noToken = await postJson(baseUrl, `/api/trips/${slug}/undo`, {});
    assert.equal(noToken.status, 401);

    const nothing = await postJson(baseUrl, `/api/trips/${slug}/undo`, {}, authed(token));
    assert.equal(nothing.status, 404);
    assert.match(nothing.body.error, /没有可撤销/);
  });

  it('drops the snapshot as soon as any new edit happens', async () => {
    const { slug, token, stopId } = await createTripWithStop('朝天门');

    const deleted = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${slug}/stops/${stopId}`,
      null,
      authed(token)
    );
    assert.equal(deleted.body.undo.count, 1);

    const added = await addStop(slug, token, {
      day_id: null,
      name: '之后新增的点',
      lng: 106.55,
      lat: 29.56,
    });
    assert.equal(added.undo.count, 0, '新操作后旧快照不再保留');

    const nothing = await postJson(baseUrl, `/api/trips/${slug}/undo`, {}, authed(token));
    assert.equal(nothing.status, 404);
    assert.match(nothing.body.error, /没有可撤销/);
    assert.equal(nothing.body.needsConfirm, undefined);
  });

  it('keeps only the most recent delete when several deletes follow each other', async () => {
    const trip = await createTrip('连续删除');
    const first = await addStop(trip.slug, trip.token, {
      day_id: trip.days[0].id,
      name: '李子坝',
      lng: 106.5397,
      lat: 29.5542,
    });
    const second = await addStop(trip.slug, trip.token, {
      day_id: trip.days[0].id,
      name: '鹅岭二厂',
      lng: 106.5417,
      lat: 29.5525,
    });

    const firstDelete = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${trip.slug}/stops/${first.createdStopId}`,
      null,
      authed(trip.token)
    );
    assert.equal(firstDelete.body.undo.label, '删除地点「李子坝」');

    const secondDelete = await request(
      baseUrl,
      'DELETE',
      `/api/trips/${trip.slug}/stops/${second.createdStopId}`,
      null,
      authed(trip.token)
    );
    assert.equal(secondDelete.body.undo.count, 1, '只保留最近一次删除');
    assert.equal(secondDelete.body.undo.label, '删除地点「鹅岭二厂」');

    const undone = await postJson(baseUrl, `/api/trips/${trip.slug}/undo`, {}, authed(trip.token));
    assert.equal(undone.status, 200);
    assert.equal(undone.body.stops.length, 1, '只恢复第二次删除，第一次删除不可撤销');
    assert.equal(undone.body.stops[0].id, second.createdStopId);
    assert.equal(undone.body.undo.count, 0);

    const again = await postJson(baseUrl, `/api/trips/${trip.slug}/undo`, {}, authed(trip.token));
    assert.equal(again.status, 404);
  });
});
