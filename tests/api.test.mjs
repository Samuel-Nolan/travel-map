import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server/app.mjs';

function requestJson(baseUrl, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${baseUrl}${urlPath}`,
      {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = raw;
          }
          resolve({ status: res.statusCode, body: json });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

describe('Lushu Travel Map API (Node + SQLite)', () => {
  let server;
  let baseUrl;
  let closeDb;

  before(async () => {
    const instance = createApp({ dbPath: ':memory:' });
    closeDb = instance.close;
    await new Promise((resolve) => {
      server = instance.app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    closeDb();
  });

  it('seeds default Hangzhou and Chengdu trips without exposing passcode hashes', async () => {
    const listRes = await requestJson(baseUrl, 'GET', '/api/trips');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.trips.length >= 2);

    const hz = await requestJson(baseUrl, 'GET', '/api/trips/hangzhou-weekend');
    assert.equal(hz.status, 200);
    assert.equal(hz.body.trip.city, '杭州');
    assert.equal(hz.body.trip.passcode_hash, undefined);
    assert.equal(hz.body.days.length, 2);
    assert.ok(hz.body.stops.length >= 10);
    assert.ok(hz.body.wishlistCount >= 4);
    assert.ok(hz.body.segments.length >= 5);
  });

  it('enforces read-only protection unless unlocked with passcode', async () => {
    const unauth = await requestJson(baseUrl, 'POST', '/api/trips/hangzhou-weekend/stops', {
      name: '未经授权测试点',
      lng: 120.15,
      lat: 30.25,
    });
    assert.equal(unauth.status, 401);

    const badUnlock = await requestJson(baseUrl, 'POST', '/api/trips/hangzhou-weekend/unlock', {
      passcode: '0000',
    });
    assert.equal(badUnlock.status, 401);

    const okUnlock = await requestJson(baseUrl, 'POST', '/api/trips/hangzhou-weekend/unlock', {
      passcode: '6688',
    });
    assert.equal(okUnlock.status, 200);
    assert.ok(okUnlock.body.editToken);
  });

  it('creates a trip, adds stops to wishlist and days, reorders, caches route segments, and forks', async () => {
    const created = await requestJson(baseUrl, 'POST', '/api/trips', {
      title: '测试西安周末游',
      city: '西安',
      daysCount: 2,
      passcode: '1234',
    });
    assert.equal(created.status, 201);
    const slug = created.body.trip.slug;
    const token = created.body.editToken;
    const day1Id = created.body.days[0].id;

    // Add stop to wishlist
    const addWish = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/stops`,
      {
        day_id: null,
        name: '洒金桥早市',
        lng: 108.931,
        lat: 34.267,
        category: 'food',
        stay_minutes: 60,
        notes: '胡辣汤 + 肉夹馍',
      },
      { 'x-edit-token': token }
    );
    assert.equal(addWish.status, 201);
    assert.equal(addWish.body.wishlistCount, 1);

    // Add two stops to Day 1 -> automatically creates 1 segment
    const addS1 = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/stops`,
      {
        day_id: day1Id,
        name: '钟鼓楼',
        lng: 108.947,
        lat: 34.261,
        category: 'scenic',
      },
      { 'x-edit-token': token }
    );
    const stop1Id = addS1.body.createdStopId;

    const addS2 = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/stops`,
      {
        day_id: day1Id,
        name: '大雁塔',
        lng: 108.964,
        lat: 34.219,
        category: 'scenic',
      },
      { 'x-edit-token': token }
    );
    const stop2Id = addS2.body.createdStopId;
    assert.equal(addS2.body.segments.length, 1);
    const segId = addS2.body.segments[0].id;

    // Update segment mode & AMap polyline cache
    const segUpdate = await requestJson(
      baseUrl,
      'PATCH',
      `/api/trips/${slug}/segments/${segId}`,
      {
        travel_mode: 'transit',
        distance_m: 5400,
        duration_sec: 1320,
        polyline: [
          [108.947, 34.261],
          [108.955, 34.24],
          [108.964, 34.219],
        ],
        source: 'amap',
      },
      { 'x-edit-token': token }
    );
    assert.equal(segUpdate.status, 200);
    assert.equal(segUpdate.body.segments[0].source, 'amap');
    assert.equal(segUpdate.body.segments[0].duration_sec, 1320);

    // Reorder stops in Day 1
    const reordered = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/reorder`,
      {
        day_id: day1Id,
        orderedStopIds: [stop2Id, stop1Id],
      },
      { 'x-edit-token': token }
    );
    assert.equal(reordered.status, 200);
    const day1Stops = reordered.body.stops
      .filter((s) => s.day_id === day1Id)
      .sort((a, b) => a.sort_order - b.sort_order);
    assert.equal(day1Stops[0].id, stop2Id);
    assert.equal(day1Stops[1].id, stop1Id);

    // Fork trip without needing source edit token
    const forked = await requestJson(baseUrl, 'POST', `/api/trips/${slug}/fork`, {
      title: '西安二刷副本',
      passcode: '9999',
    });
    assert.equal(forked.status, 201);
    assert.equal(forked.body.trip.forked_from, slug);
    assert.equal(forked.body.stops.length, 3);
    assert.equal(forked.body.segments.length, 1);
  });

  it('caches POI searches in SQLite and serves cached hits', async () => {
    const cachePut = await requestJson(baseUrl, 'POST', '/api/poi/cache', {
      q: '西湖茶馆',
      city: '杭州',
      results: [
        {
          poi_id: 'custom-tea-1',
          city: '杭州',
          name: '郭庄茶室',
          address: '西湖区杨公堤28号',
          lng: 120.133,
          lat: 30.244,
          category: 'cafe',
          stay_minutes: 60,
          closed_info: '',
          reservation_note: '',
          notes: '',
        },
      ],
    });
    assert.equal(cachePut.status, 200);

    const hit = await requestJson(
      baseUrl,
      'GET',
      `/api/poi/search?city=${encodeURIComponent('杭州')}&q=${encodeURIComponent('西湖茶馆')}`
    );
    assert.equal(hit.status, 200);
    assert.equal(hit.body.cached, true);
    assert.equal(hit.body.results[0].name, '郭庄茶室');
  });

  it('swaps Day 1 and Day 2 itineraries together with stops, segments, summaries, and synced day titles', async () => {
    const created = await requestJson(baseUrl, 'POST', '/api/trips', {
      title: '测试日程互换',
      city: '成都',
      daysCount: 2,
      passcode: '1234',
    });
    assert.equal(created.status, 201);
    const slug = created.body.trip.slug;
    const token = created.body.editToken;
    const [day1, day2] = created.body.days;

    await requestJson(
      baseUrl,
      'PATCH',
      `/api/trips/${slug}/days/${day1.id}`,
      { title: '第 1 天路线', summary: '第一天简介' },
      { 'x-edit-token': token }
    );
    await requestJson(
      baseUrl,
      'PATCH',
      `/api/trips/${slug}/days/${day2.id}`,
      { title: '第 2 天路线', summary: '第二天简介' },
      { 'x-edit-token': token }
    );

    const stopDay1 = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/stops`,
      { day_id: day1.id, name: '熊猫基地', lng: 104.145, lat: 30.738 },
      { 'x-edit-token': token }
    );
    const stopDay2A = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/stops`,
      { day_id: day2.id, name: '人民公园', lng: 104.055, lat: 30.659 },
      { 'x-edit-token': token }
    );
    const stopDay2B = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/stops`,
      { day_id: day2.id, name: '杜甫草堂', lng: 104.028, lat: 30.66 },
      { 'x-edit-token': token }
    );
    assert.equal(stopDay2B.body.segments.length, 1);

    const swapped = await requestJson(
      baseUrl,
      'POST',
      `/api/trips/${slug}/days/reorder`,
      { orderedDayIds: [day2.id, day1.id] },
      { 'x-edit-token': token }
    );
    assert.equal(swapped.status, 200);
    assert.equal(swapped.body.days[0].id, day2.id);
    assert.equal(swapped.body.days[0].day_index, 1);
    assert.equal(swapped.body.days[0].title, '第 1 天路线');
    assert.equal(swapped.body.days[0].date_label, 'Day 1');
    assert.equal(swapped.body.days[0].summary, '第二天简介');

    assert.equal(swapped.body.days[1].id, day1.id);
    assert.equal(swapped.body.days[1].day_index, 2);
    assert.equal(swapped.body.days[1].title, '第 2 天路线');
    assert.equal(swapped.body.days[1].date_label, 'Day 2');
    assert.equal(swapped.body.days[1].summary, '第一天简介');

    const newDay1Stops = swapped.body.stops.filter((s) => s.day_id === swapped.body.days[0].id);
    const newDay2Stops = swapped.body.stops.filter((s) => s.day_id === swapped.body.days[1].id);
    assert.deepEqual(
      newDay1Stops.map((s) => s.id),
      [stopDay2A.body.createdStopId, stopDay2B.body.createdStopId]
    );
    assert.deepEqual(
      newDay2Stops.map((s) => s.id),
      [stopDay1.body.createdStopId]
    );
    assert.equal(swapped.body.segments.length, 1);
    assert.equal(swapped.body.segments[0].day_id, swapped.body.days[0].id);
  });
});
