import AMapLoader from '@amap/amap-jsapi-loader';
import type {
  AmapClientSettings,
  AmapMapStyle,
  AppConfig,
  PoiSearchResult,
  StopCategory,
  TravelMode,
  TripStop,
} from '../types';

const STORAGE_KEY = 'lushu_amap_settings';

// 高德 JS API 2.0 没有独立的地铁图层，地铁线路由底图样式决定是否渲染
export const AMAP_MAP_STYLES: { id: AmapMapStyle; label: string; hint: string }[] = [
  { id: 'whitesmoke', label: '极简', hint: '灰白底图，不显示地铁线路' },
  { id: 'light', label: '浅色', hint: '浅灰底 + 淡彩，显示地铁线路' },
  { id: 'macaron', label: '粉彩', hint: '柔和配色，显示地铁线路' },
  { id: 'fresh', label: '清新', hint: '黄绿底色，显示地铁线路' },
  { id: 'normal', label: '标准', hint: '传统彩色地图，地铁线路最清晰' },
];

export const DEFAULT_AMAP_MAP_STYLE: AmapMapStyle = 'whitesmoke';

function normalizeMapStyle(value: unknown): AmapMapStyle {
  return AMAP_MAP_STYLES.some((style) => style.id === value)
    ? (value as AmapMapStyle)
    : DEFAULT_AMAP_MAP_STYLE;
}

export function loadAmapClientSettings(): AmapClientSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { key: '', jscode: '', preferAmap: true, mapStyle: DEFAULT_AMAP_MAP_STYLE };
    }
    const parsed = JSON.parse(raw);
    return {
      key: String(parsed.key || ''),
      jscode: String(parsed.jscode || ''),
      preferAmap: parsed.preferAmap !== false,
      mapStyle: normalizeMapStyle(parsed.mapStyle),
    };
  } catch {
    return { key: '', jscode: '', preferAmap: true, mapStyle: DEFAULT_AMAP_MAP_STYLE };
  }
}

export function saveAmapClientSettings(settings: AmapClientSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function resolveAmapCredentials(
  serverConfig: AppConfig | null,
  clientSettings: AmapClientSettings
): {
  canLoadAmap: boolean;
  key: string;
  useServerProxy: boolean;
  securityJsCode: string;
  source: 'server' | 'client' | 'none';
} {
  if (!clientSettings.preferAmap) {
    return {
      canLoadAmap: false,
      key: '',
      useServerProxy: false,
      securityJsCode: '',
      source: 'none',
    };
  }

  if (clientSettings.key.trim()) {
    return {
      canLoadAmap: true,
      key: clientSettings.key.trim(),
      useServerProxy: false,
      securityJsCode: clientSettings.jscode.trim(),
      source: 'client',
    };
  }

  if (serverConfig?.amapKey) {
    return {
      canLoadAmap: true,
      key: serverConfig.amapKey,
      useServerProxy: serverConfig.hasServerJsCodeProxy,
      securityJsCode: '',
      source: 'server',
    };
  }

  return {
    canLoadAmap: false,
    key: '',
    useServerProxy: false,
    securityJsCode: '',
    source: 'none',
  };
}

declare global {
  interface Window {
    _AMapSecurityConfig?: {
      securityJsCode?: string;
      serviceHost?: string;
    };
    AMap?: any;
  }
}

let loadedKeySignature = '';

export async function loadAmapSdk(
  key: string,
  useServerProxy: boolean,
  securityJsCode: string
): Promise<any> {
  const sig = `${key}::${useServerProxy ? 'proxy' : securityJsCode}`;
  if (window.AMap && loadedKeySignature === sig) {
    return window.AMap;
  }

  if (useServerProxy) {
    window._AMapSecurityConfig = {
      serviceHost: `${window.location.origin}/_AMapService`,
    };
  } else if (securityJsCode) {
    window._AMapSecurityConfig = {
      securityJsCode,
    };
  }

  const AMap = await AMapLoader.load({
    key,
    version: '2.0',
    plugins: [
      'AMap.PlaceSearch',
      'AMap.Walking',
      'AMap.Driving',
      'AMap.Transfer',
      'AMap.Riding',
      'AMap.Geocoder',
      'AMap.Scale',
    ],
  });
  loadedKeySignature = sig;
  return AMap;
}

function mapCategory(typeStr = ''): StopCategory {
  if (typeStr.includes('餐饮') || typeStr.includes('美食')) return 'food';
  if (typeStr.includes('咖啡') || typeStr.includes('茶')) return 'cafe';
  if (typeStr.includes('住宿') || typeStr.includes('酒店')) return 'hotel';
  if (typeStr.includes('交通') || typeStr.includes('地铁') || typeStr.includes('站')) {
    return 'transport';
  }
  return 'scenic';
}

export async function searchWithAmapJs(
  AMap: any,
  keyword: string,
  city: string
): Promise<PoiSearchResult[]> {
  return new Promise((resolve, reject) => {
    const placeSearch = new AMap.PlaceSearch({
      city: city || '全国',
      pageSize: 10,
      pageIndex: 1,
    });
    placeSearch.search(keyword, (status: string, result: any) => {
      if (status === 'complete' && result?.poiList?.pois) {
        const mapped: PoiSearchResult[] = result.poiList.pois
          .filter((p: any) => p.location)
          .map((p: any) => ({
            poi_id: String(p.id || ''),
            city: p.cityname || city,
            name: String(p.name || ''),
            address: [p.adname, p.address].filter(Boolean).join(' · '),
            lng: Number(p.location.lng),
            lat: Number(p.location.lat),
            category: mapCategory(p.type || ''),
            stay_minutes: 0,
            closed_info: '',
            reservation_note: '',
            notes: p.type ? `高德分类：${p.type}` : '',
          }));
        resolve(mapped);
      } else if (status === 'no_data') {
        resolve([]);
      } else {
        reject(new Error('高德 POI 搜索失败，请检查 Key 配额或网络'));
      }
    });
  });
}

export async function computeAmapRoute(
  AMap: any,
  from: Pick<TripStop, 'lng' | 'lat'>,
  to: Pick<TripStop, 'lng' | 'lat'>,
  mode: TravelMode,
  city: string
): Promise<{
  distance_m: number;
  duration_sec: number;
  polyline: [number, number][];
} | null> {
  return new Promise((resolve) => {
    const start = [from.lng, from.lat];
    const end = [to.lng, to.lat];

    const extractPoints = (points: any[] = []): [number, number][] =>
      points
        .map((pt: any) => [Number(pt.lng ?? pt[0]), Number(pt.lat ?? pt[1])] as [number, number])
        .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));

    if (mode === 'walking') {
      const planner = new AMap.Walking({});
      planner.search(start, end, (status: string, result: any) => {
        const route = result?.routes?.[0];
        if (status === 'complete' && route) {
          const pts: [number, number][] = [];
          for (const step of route.steps || []) {
            pts.push(...extractPoints(step.path));
          }
          resolve({
            distance_m: Math.round(route.distance || 0),
            duration_sec: Math.round(route.time || 60),
            polyline: pts.length >= 2 ? pts : [start as [number, number], end as [number, number]],
          });
        } else {
          resolve(null);
        }
      });
      return;
    }

    if (mode === 'riding') {
      const planner = new AMap.Riding({});
      planner.search(start, end, (status: string, result: any) => {
        const route = result?.routes?.[0];
        if (status === 'complete' && route) {
          const pts: [number, number][] = [];
          for (const ride of route.rides || []) {
            pts.push(...extractPoints(ride.path));
          }
          resolve({
            distance_m: Math.round(route.distance || 0),
            duration_sec: Math.round(route.time || 60),
            polyline: pts.length >= 2 ? pts : [start as [number, number], end as [number, number]],
          });
        } else {
          resolve(null);
        }
      });
      return;
    }

    if (mode === 'transit') {
      const planner = new AMap.Transfer({ city: city || '杭州', nightflag: 1 });
      planner.search(start, end, (status: string, result: any) => {
        const plan = result?.plans?.[0];
        if (status === 'complete' && plan) {
          const pts: [number, number][] = [];
          for (const seg of plan.segments || []) {
            if (seg.transit?.path) {
              pts.push(...extractPoints(seg.transit.path));
            } else if (seg.walking?.path) {
              pts.push(...extractPoints(seg.walking.path));
            }
          }
          resolve({
            distance_m: Math.round(plan.distance || 0),
            duration_sec: Math.round(plan.time || 60),
            polyline: pts.length >= 2 ? pts : [start as [number, number], end as [number, number]],
          });
        } else {
          resolve(null);
        }
      });
      return;
    }

    const planner = new AMap.Driving({});
    planner.search(start, end, (status: string, result: any) => {
      const route = result?.routes?.[0];
      if (status === 'complete' && route) {
        const pts: [number, number][] = [];
        for (const step of route.steps || []) {
          pts.push(...extractPoints(step.path));
        }
        resolve({
          distance_m: Math.round(route.distance || 0),
          duration_sec: Math.round(route.time || 60),
          polyline: pts.length >= 2 ? pts : [start as [number, number], end as [number, number]],
        });
      } else {
        resolve(null);
      }
    });
  });
}
