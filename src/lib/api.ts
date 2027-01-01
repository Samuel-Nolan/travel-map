import type {
  AppConfig,
  PoiSearchResult,
  RouteSegment,
  StopCategory,
  TravelMode,
  TripPayload,
  TripSummary,
} from '../types';

const TOKEN_PREFIX = 'lushu_edit_token:';

export function getStoredEditToken(slug: string): string {
  try {
    return localStorage.getItem(`${TOKEN_PREFIX}${slug}`) || '';
  } catch {
    return '';
  }
}

export function saveStoredEditToken(slug: string, token: string): void {
  try {
    if (token) {
      localStorage.setItem(`${TOKEN_PREFIX}${slug}`, token);
    } else {
      localStorage.removeItem(`${TOKEN_PREFIX}${slug}`);
    }
  } catch {
    // ignore storage errors
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败 (${res.status})`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

async function requestJson<T>(
  url: string,
  options: RequestInit & { editToken?: string } = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.editToken) {
    headers.set('x-edit-token', options.editToken);
  }

  return parseResponse<T>(await fetch(url, { ...options, headers }));
}

async function requestBlob<T>(url: string, blob: Blob, editToken: string): Promise<T> {
  return parseResponse<T>(
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': blob.type, 'x-edit-token': editToken },
      body: blob,
    })
  );
}

export const api = {
  getConfig: () => requestJson<AppConfig>('/api/config'),

  listTrips: () => requestJson<{ trips: TripSummary[] }>('/api/trips'),

  getTrip: (slug: string) => requestJson<TripPayload>(`/api/trips/${encodeURIComponent(slug)}`),

  createTrip: (payload: {
    title: string;
    city: string;
    description?: string;
    daysCount: number;
    passcode: string;
  }) =>
    requestJson<TripPayload & { editToken: string; expiresAt: number }>('/api/trips', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  unlockTrip: (slug: string, passcode: string) =>
    requestJson<{ editToken: string; expiresAt: number }>(
      `/api/trips/${encodeURIComponent(slug)}/unlock`,
      {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      }
    ),

  updateTrip: (
    slug: string,
    payload: { title?: string; city?: string; description?: string },
    editToken: string
  ) =>
    requestJson<TripPayload>(`/api/trips/${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      editToken,
    }),

  forkTrip: (slug: string, payload: { title: string; passcode: string }) =>
    requestJson<TripPayload & { editToken: string; expiresAt: number }>(
      `/api/trips/${encodeURIComponent(slug)}/fork`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  addDay: (slug: string, payload: { title?: string; date_label?: string }, editToken: string) =>
    requestJson<TripPayload>(`/api/trips/${encodeURIComponent(slug)}/days`, {
      method: 'POST',
      body: JSON.stringify(payload),
      editToken,
    }),

  updateDay: (
    slug: string,
    dayId: string,
    payload: { title?: string; date_label?: string; summary?: string },
    editToken: string
  ) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/days/${encodeURIComponent(dayId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
        editToken,
      }
    ),

  deleteDay: (slug: string, dayId: string, editToken: string) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/days/${encodeURIComponent(dayId)}`,
      {
        method: 'DELETE',
        editToken,
      }
    ),
  reorderDays: (
    slug: string,
    payload: { orderedDayIds: string[] },
    editToken: string
  ) =>
    requestJson<TripPayload>(`/api/trips/${encodeURIComponent(slug)}/days/reorder`, {
      method: 'POST',
      body: JSON.stringify(payload),
      editToken,
    }),

  addStop: (
    slug: string,
    payload: {
      day_id: string | null;
      poi_id?: string;
      name: string;
      address?: string;
      lng: number;
      lat: number;
      category?: StopCategory;
      stay_minutes?: number;
      closed_info?: string;
      reservation_note?: string;
      notes?: string;
      cost_estimate?: number;
    },
    editToken: string
  ) =>
    requestJson<TripPayload & { createdStopId: string }>(
      `/api/trips/${encodeURIComponent(slug)}/stops`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        editToken,
      }
    ),

  updateStop: (
    slug: string,
    stopId: string,
    payload: Partial<{
      day_id: string | null;
      name: string;
      address: string;
      lng: number;
      lat: number;
      category: StopCategory;
      stay_minutes: number;
      closed_info: string;
      reservation_note: string;
      notes: string;
      cost_estimate: number;
    }>,
    editToken: string
  ) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/stops/${encodeURIComponent(stopId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
        editToken,
      }
    ),

  deleteStop: (slug: string, stopId: string, editToken: string) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/stops/${encodeURIComponent(stopId)}`,
      {
        method: 'DELETE',
        editToken,
      }
    ),

  uploadStopPhoto: (slug: string, stopId: string, blob: Blob, editToken: string) =>
    requestBlob<TripPayload & { createdPhotoId: string }>(
      `/api/trips/${encodeURIComponent(slug)}/stops/${encodeURIComponent(stopId)}/photos`,
      blob,
      editToken
    ),

  setStopPhotoCover: (slug: string, stopId: string, photoId: string, editToken: string) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/stops/${encodeURIComponent(stopId)}/photos/${encodeURIComponent(photoId)}`,
      {
        method: 'PATCH',
        editToken,
      }
    ),

  deleteStopPhoto: (slug: string, stopId: string, photoId: string, editToken: string) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/stops/${encodeURIComponent(stopId)}/photos/${encodeURIComponent(photoId)}`,
      {
        method: 'DELETE',
        editToken,
      }
    ),

  undoTrip: (slug: string, editToken: string, force = false) =>
    requestJson<TripPayload & { restoredLabel: string }>(
      `/api/trips/${encodeURIComponent(slug)}/undo`,
      {
        method: 'POST',
        body: JSON.stringify({ force }),
        editToken,
      }
    ),

  reorderStops: (
    slug: string,
    payload: { day_id: string | null; orderedStopIds: string[] },
    editToken: string
  ) =>
    requestJson<TripPayload>(`/api/trips/${encodeURIComponent(slug)}/reorder`, {
      method: 'POST',
      body: JSON.stringify(payload),
      editToken,
    }),

  updateSegment: (
    slug: string,
    segmentId: string,
    payload: {
      travel_mode?: TravelMode;
      distance_m?: number;
      duration_sec?: number;
      polyline?: [number, number][];
      source?: 'amap' | 'estimated';
    },
    editToken: string
  ) =>
    requestJson<TripPayload>(
      `/api/trips/${encodeURIComponent(slug)}/segments/${encodeURIComponent(segmentId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
        editToken,
      }
    ),

  searchPoi: (q: string, city: string) =>
    requestJson<{ results: PoiSearchResult[]; cached: boolean; source: string }>(
      `/api/poi/search?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city)}`
    ),

  cachePoiSearch: (q: string, city: string, results: PoiSearchResult[]) =>
    requestJson<{ ok: boolean }>('/api/poi/cache', {
      method: 'POST',
      body: JSON.stringify({ q, city, results }),
    }),
};

export type { RouteSegment };
