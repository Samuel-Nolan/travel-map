export type StopCategory =
  | 'scenic'
  | 'food'
  | 'hotel'
  | 'cafe'
  | 'transport'
  | 'photo';

export type TravelMode = 'walking' | 'transit' | 'driving' | 'riding';

export interface Trip {
  id: string;
  slug: string;
  title: string;
  city: string;
  description: string;
  forked_from: string | null;
  center_lng: number;
  center_lat: number;
  created_at: string;
  updated_at: string;
}

export interface TripSummary extends Trip {
  dayCount: number;
  stopCount: number;
  /** 路书总封面图，未设置时为 null */
  cover_url: string | null;
}

export interface TripDay {
  id: string;
  trip_id: string;
  day_index: number;
  title: string;
  date_label: string;
  summary: string;
  color: string;
}

export interface TripStop {
  id: string;
  trip_id: string;
  day_id: string | null;
  sort_order: number;
  poi_id: string;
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
  created_at: string;
}

export interface StopPhoto {
  id: string;
  trip_id: string;
  stop_id: string;
  file_name: string;
  mime_type: string;
  byte_size: number;
  sort_order: number;
  is_cover: number;
  created_at: string;
  url: string;
}

export interface RouteSegment {
  id: string;
  trip_id: string;
  day_id: string;
  from_stop_id: string;
  to_stop_id: string;
  travel_mode: TravelMode;
  distance_m: number;
  duration_sec: number;
  polyline: [number, number][];
  source: 'amap' | 'estimated';
  updated_at: string;
}

export interface DayStats {
  stopCount: number;
  stayMinutes: number;
  travelSeconds: number;
  distanceMeters: number;
  budgetTotal: number;
}

export interface TripUndoInfo {
  count: number;
  label: string | null;
}

export interface TripPayload {
  trip: Trip;
  days: TripDay[];
  stops: TripStop[];
  segments: RouteSegment[];
  photos: StopPhoto[];
  dayStats: Record<string, DayStats>;
  wishlistCount: number;
  undo: TripUndoInfo;
}

export interface PoiSearchResult {
  poi_id: string;
  city: string;
  name: string;
  address: string;
  lng: number;
  lat: number;
  category: StopCategory;
  stay_minutes: number;
  closed_info: string;
  reservation_note: string;
  notes: string;
}

export interface AppConfig {
  amapKey: string;
  hasServerJsCodeProxy: boolean;
  hasWebServiceKey: boolean;
  cityCenters: Record<string, { lng: number; lat: number }>;
  citySlugs: Record<string, string>;
}

export type AmapMapStyle = 'whitesmoke' | 'light' | 'macaron' | 'fresh' | 'normal';

export interface AmapClientSettings {
  key: string;
  jscode: string;
  preferAmap: boolean;
  mapStyle: AmapMapStyle;
}
