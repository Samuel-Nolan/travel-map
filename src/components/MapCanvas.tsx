import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, MapPinPlus, Navigation } from 'lucide-react';
import type {
  AmapClientSettings,
  AppConfig,
  PoiSearchResult,
  RouteSegment,
  Trip,
  TripDay,
  TripStop,
} from '../types';
import { loadAmapSdk, resolveAmapCredentials } from '../lib/amap';
import {
  CATEGORY_META,
  TRAVEL_MODE_META,
  buildAmapNavigationUrl,
  formatDistance,
  formatDurationSeconds,
  hasPitfallWarning,
} from '../lib/format';
import { CartographicCanvas } from './CartographicCanvas';

// 地图底色与备选池中性灰标点（与离线画布保持一致）
const MAP_LAND = '#F2F2F7';
const MAP_NEUTRAL = '#8E8E93';

interface MapCanvasProps {
  trip: Trip;
  days: TripDay[];
  stops: TripStop[];
  segments: RouteSegment[];
  activeTab: string;
  selectedStopId: string | null;
  pickPinMode: boolean;
  previewPoi: PoiSearchResult | null;
  centerOffsetY: number;
  isEditMode: boolean;
  serverConfig: AppConfig | null;
  clientSettings: AmapClientSettings;
  onSelectStop: (stopId: string | null) => void;
  onClearPreview: () => void;
  onPickCoordinates: (lng: number, lat: number, resolvedAddress?: string) => void;
  onOpenStopDetail: (stop: TripStop) => void;
  onOpenAmapSettings: () => void;
  onAmapInstanceChange: (amap: any | null) => void;
}

export const MapCanvas: React.FC<MapCanvasProps> = (props) => {
  const {
    trip,
    days,
    stops,
    segments,
    activeTab,
    selectedStopId,
    pickPinMode,
    previewPoi,
    centerOffsetY,
    isEditMode,
    serverConfig,
    clientSettings,
    onSelectStop,
    onClearPreview,
    onPickCoordinates,
    onOpenStopDetail,
    onOpenAmapSettings,
    onAmapInstanceChange,
  } = props;

  const creds = useMemo(
    () => resolveAmapCredentials(serverConfig, clientSettings),
    [serverConfig, clientSettings]
  );

  const [amapState, setAmapState] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'idle'
  );
  const [amapError, setAmapError] = useState('');
  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const amapNsRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);
  const previewMarkerRef = useRef<any>(null);

  const dayMap = useMemo(() => {
    const m = new Map<string, TripDay>();
    days.forEach((d) => m.set(d.id, d));
    return m;
  }, [days]);

  const stopIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (const day of days) {
      const list = stops
        .filter((s) => s.day_id === day.id)
        .sort((a, b) => a.sort_order - b.sort_order);
      list.forEach((s, idx) => map.set(s.id, idx + 1));
    }
    return map;
  }, [days, stops]);

  // Load AMap JS API when credentials exist
  useEffect(() => {
    let cancelled = false;
    if (!creds.canLoadAmap) {
      setAmapState('idle');
      setAmapError('');
      onAmapInstanceChange(null);
      if (mapRef.current) {
        mapRef.current.destroy();
        mapRef.current = null;
      }
      return;
    }

    setAmapState('loading');
    setAmapError('');
    loadAmapSdk(creds.key, creds.useServerProxy, creds.securityJsCode)
      .then((AMap) => {
        if (cancelled || !mapHostRef.current) return;
        amapNsRef.current = AMap;
        onAmapInstanceChange(AMap);

        if (mapRef.current) {
          mapRef.current.destroy();
          mapRef.current = null;
        }

        const map = new AMap.Map(mapHostRef.current, {
          zoom: 13,
          center: [trip.center_lng, trip.center_lat],
          mapStyle: `amap://styles/${clientSettings.mapStyle}`,
          viewMode: '2D',
        });
        if (AMap.Scale) {
          map.addControl(new AMap.Scale());
        }
        mapRef.current = map;
        setAmapState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        onAmapInstanceChange(null);
        setAmapError(err instanceof Error ? err.message : '高德地图加载失败');
        setAmapState('error');
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creds.canLoadAmap, creds.key, creds.useServerProxy, creds.securityJsCode]);

  // 切换底图样式时只换样式，不重建地图（地铁线路由样式决定）
  useEffect(() => {
    const map = mapRef.current;
    if (!map || amapState !== 'ready') return;
    map.setMapStyle(`amap://styles/${clientSettings.mapStyle}`);
  }, [clientSettings.mapStyle, amapState]);

  // Destroy map on unmount
  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.destroy();
        mapRef.current = null;
      }
    };
  }, []);

  // Re-center when switching trip
  useEffect(() => {
    if (amapState !== 'ready' || !mapRef.current) return;
    mapRef.current.setCenter([trip.center_lng, trip.center_lat]);
    mapRef.current.setZoom(12.5);
  }, [trip.id, trip.center_lng, trip.center_lat, amapState]);

  // Handle map click for pickPinMode
  useEffect(() => {
    const map = mapRef.current;
    const AMap = amapNsRef.current;
    if (amapState !== 'ready' || !map || !AMap) return;

    const handler = (e: any) => {
      if (!e?.lnglat) return;
      const lng = Number(e.lnglat.lng.toFixed(6));
      const lat = Number(e.lnglat.lat.toFixed(6));
      if (pickPinMode && isEditMode) {
        if (AMap.Geocoder) {
          const geocoder = new AMap.Geocoder({});
          geocoder.getAddress([lng, lat], (status: string, res: any) => {
            const addr =
              status === 'complete' ? res?.regeocode?.formattedAddress || '' : '';
            onPickCoordinates(lng, lat, addr);
          });
        } else {
          onPickCoordinates(lng, lat);
        }
      } else {
        onSelectStop(null);
        onClearPreview();
      }
    };

    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [amapState, pickPinMode, isEditMode, onPickCoordinates, onSelectStop, onClearPreview]);

  // Render overlays (markers & polylines) in AMap
  useEffect(() => {
    const map = mapRef.current;
    const AMap = amapNsRef.current;
    if (amapState !== 'ready' || !map || !AMap) return;

    if (overlaysRef.current.length > 0) {
      map.remove(overlaysRef.current);
      overlaysRef.current = [];
    }

    const nextOverlays: any[] = [];

    // Polylines
    for (const seg of segments) {
      if (!seg.polyline || seg.polyline.length < 2) continue;
      const day = dayMap.get(seg.day_id);
      const isFocused = activeTab === 'all' || activeTab === seg.day_id;
      // 白色描边垫底：让彩色路线在浅底上保持干净
      const casing = new AMap.Polyline({
        path: seg.polyline,
        strokeColor: '#FFFFFF',
        strokeWeight: isFocused ? 8 : 6,
        strokeOpacity: isFocused ? 0.92 : 0.3,
        strokeStyle: 'solid',
        lineJoin: 'round',
        lineCap: 'round',
        zIndex: isFocused ? 29 : 9,
      });
      nextOverlays.push(casing);

      const line = new AMap.Polyline({
        path: seg.polyline,
        strokeColor: day?.color || MAP_NEUTRAL,
        strokeWeight: isFocused ? 5 : 4,
        strokeOpacity: isFocused ? 0.92 : 0.3,
        strokeStyle: seg.travel_mode === 'walking' ? 'dashed' : 'solid',
        lineJoin: 'round',
        lineCap: 'round',
        zIndex: isFocused ? 30 : 10,
      });
      nextOverlays.push(line);
    }

    // Markers
    for (const stop of stops) {
      const day = stop.day_id ? dayMap.get(stop.day_id) : null;
      const orderNum = stopIndexById.get(stop.id);
      const isSelected = stop.id === selectedStopId;
      const isWishlist = !stop.day_id;
      const color = day ? day.color : MAP_NEUTRAL;
      const isFocused =
        activeTab === 'all' ||
        (activeTab === 'wishlist' && isWishlist) ||
        activeTab === stop.day_id ||
        isWishlist;

      // 徽标尺寸与 .pin-badge（26px）一致
      const size = 26;

      // content 必须恰好等于徽标尺寸：AMap 把 content 左上角对齐坐标点再应用 offset，
      // 一旦被下方名称标签撑大，徽标中心就会偏离连线端点。
      const markerEl = document.createElement('div');
      markerEl.style.cssText = `
        position:relative;width:${size}px;height:${size}px;cursor:pointer;
        opacity:${isFocused ? 1 : 0.45};
      `;

      const badge = document.createElement('div');
      badge.className = 'pin-badge';
      badge.style.cssText = `
        width:100%;height:100%;
        background:${color};
        transform:scale(${isSelected ? 1.15 : 1});
      `;
      badge.textContent = isWishlist ? '★' : String(orderNum ?? '');
      markerEl.appendChild(badge);

      if (isSelected || activeTab === stop.day_id || activeTab === 'all') {
        const label = document.createElement('div');
        label.className = 'pin-label';
        if (isSelected) label.dataset.selected = 'true';
        label.style.cssText = `
          position:absolute;top:${size + 5}px;left:50%;transform:translateX(-50%);
        `;
        label.textContent = stop.name;
        markerEl.appendChild(label);
      }

      const marker = new AMap.Marker({
        position: [stop.lng, stop.lat],
        content: markerEl,
        offset: new AMap.Pixel(-size / 2, -size / 2),
        zIndex: isSelected ? 100 : isWishlist ? 40 : 70,
      });
      marker.on('click', () => onSelectStop(stop.id));
      nextOverlays.push(marker);
    }

    if (nextOverlays.length > 0) {
      map.add(nextOverlays);
      overlaysRef.current = nextOverlays;
    }
  }, [amapState, stops, segments, dayMap, stopIndexById, activeTab, selectedStopId, onSelectStop]);

  // Focus selected stop in AMap
  useEffect(() => {
    if (amapState !== 'ready' || !mapRef.current || !selectedStopId) return;
    const stop = stops.find((s) => s.id === selectedStopId);
    if (!stop) return;
    mapRef.current.panTo([stop.lng, stop.lat]);
  }, [selectedStopId, stops, amapState]);

  // 预览搜索结果：地图跳到该点并放一个临时标记（不写入行程）
  useEffect(() => {
    const map = mapRef.current;
    const AMap = amapNsRef.current;
    if (amapState !== 'ready' || !map || !AMap) return;

    if (previewMarkerRef.current) {
      map.remove(previewMarkerRef.current);
      previewMarkerRef.current = null;
    }
    if (!previewPoi) return;

    const size = 30;
    const markerEl = document.createElement('div');
    markerEl.style.cssText = `position:relative;width:${size}px;height:${size}px;`;

    const badge = document.createElement('div');
    badge.className = 'pin-badge';
    badge.style.cssText = `width:100%;height:100%;background:var(--accent);box-shadow:0 0 0 3px #fff,0 4px 14px rgba(0,0,0,.3);`;
    markerEl.appendChild(badge);

    const label = document.createElement('div');
    label.className = 'pin-label';
    label.dataset.selected = 'true';
    label.style.cssText = `position:absolute;top:${size + 5}px;left:50%;transform:translateX(-50%);`;
    label.textContent = previewPoi.name;
    markerEl.appendChild(label);

    const marker = new AMap.Marker({
      position: [previewPoi.lng, previewPoi.lat],
      content: markerEl,
      offset: new AMap.Pixel(-size / 2, -size / 2),
      zIndex: 130,
    });
    map.add(marker);
    previewMarkerRef.current = marker;

    // 不用 setZoomAndCenter：实测它会把地图 zoom 置为 null，导致投影错乱、瓦片不加载
    const currentZoom = typeof map.getZoom === 'function' ? Number(map.getZoom()) : NaN;
    const zoom = Number.isFinite(currentZoom) ? Math.max(currentZoom, 16) : 16;
    map.setZoom(zoom);
    map.setCenter([previewPoi.lng, previewPoi.lat]);

    // 抽屉遮住下半屏时，等缩放动画结束后把目标点抬到可见区域中线（负值＝内容上移；
    // 只在点击预览那一刻取偏移量，避免展开/收起抽屉时地图乱跳）
    const timer = window.setTimeout(() => {
      if (centerOffsetY > 0 && typeof map.panBy === 'function') map.panBy(0, -centerOffsetY);
    }, 320);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amapState, previewPoi]);

  const handleFitAmap = () => {
    if (!mapRef.current) return;
    if (overlaysRef.current.length > 0) {
      mapRef.current.setFitView(overlaysRef.current, false, [60, 60, 60, 60]);
    } else {
      mapRef.current.setCenter([trip.center_lng, trip.center_lat]);
    }
  };

  // Use CartographicCanvas when no AMap key or if AMap errored out
  if (!creds.canLoadAmap || amapState === 'error') {
    return (
      <div className="relative h-full w-full">
        {amapState === 'error' && (
          <div className="card absolute top-3 left-3 z-40 flex items-center gap-2 px-3 py-1.5 t-foot">
            <span>高德地图未能加载（{amapError || '请检查 Key/安全密钥'}），已自动回退到离线矢量画布</span>
            <button
              type="button"
              onClick={onOpenAmapSettings}
              className="btn btn-sm btn-plain"
            >
              检查配置
            </button>
          </div>
        )}
        <CartographicCanvas
          trip={trip}
          days={days}
          stops={stops}
          segments={segments}
          activeTab={activeTab}
          selectedStopId={selectedStopId}
          pickPinMode={pickPinMode}
          previewPoi={previewPoi}
          centerOffsetY={centerOffsetY}
          isEditMode={isEditMode}
          onSelectStop={onSelectStop}
          onClearPreview={onClearPreview}
          onPickCoordinates={(lng, lat) => onPickCoordinates(lng, lat)}
          onOpenStopDetail={onOpenStopDetail}
          onOpenAmapSettings={onOpenAmapSettings}
        />
      </div>
    );
  }

  const selectedStop = stops.find((s) => s.id === selectedStopId) || null;
  const selectedDayStops = selectedStop?.day_id
    ? stops
        .filter((s) => s.day_id === selectedStop.day_id)
        .sort((a, b) => a.sort_order - b.sort_order)
    : [];
  const selectedIdx = selectedStop
    ? selectedDayStops.findIndex((s) => s.id === selectedStop.id)
    : -1;
  const prevStopForSelected = selectedIdx > 0 ? selectedDayStops[selectedIdx - 1] : null;
  const segToSelected =
    prevStopForSelected && selectedStop
      ? segments.find(
          (seg) =>
            seg.from_stop_id === prevStopForSelected.id &&
            seg.to_stop_id === selectedStop.id
        )
      : null;

  return (
    <div className="relative h-full w-full" style={{ backgroundColor: MAP_LAND }}>
      <div
        ref={mapHostRef}
        className={`h-full w-full ${pickPinMode && isEditMode ? 'cursor-crosshair' : ''}`}
      />

      {amapState === 'loading' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--bg)]/80 t-body text-[var(--ink-2)]">
          正在加载高德实景地图...
        </div>
      )}

      {pickPinMode && isEditMode && (
        <div className="toast-island absolute top-3 left-1/2 z-30 -translate-x-1/2">
          <MapPinPlus className="h-4 w-4" />
          <span>点击高德地图任意位置打点添加地点</span>
        </div>
      )}

      <div className="absolute top-3 right-3 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={handleFitAmap}
          className="map-control"
          title="总览路线视野"
        >
          <LocateFixed className="h-4 w-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={onOpenAmapSettings}
        className="card absolute top-3 left-3 z-20 hidden sm:inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1 t-cap text-[var(--ink-2)] hover:text-[var(--accent)]"
      >
        <span className="h-2 w-2 rounded-full bg-[var(--success)]" />
        高德 JS API 2.0 实景底图已接入 · 管理配置
      </button>

      {selectedStop && (
        <div className="card shadow-[var(--shadow-pop)] absolute bottom-3 right-3 left-3 sm:left-auto sm:w-85 z-30 p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="chip">
                  <span
                    className="chip-dot"
                    style={{
                      backgroundColor:
                        CATEGORY_META[selectedStop.category]?.dot ||
                        CATEGORY_META.scenic.dot,
                    }}
                  />
                  {CATEGORY_META[selectedStop.category]?.label || '景点'}
                </span>
                {selectedStop.day_id ? (
                  <span className="chip tabular-nums">
                    <span
                      className="chip-dot"
                      style={{
                        backgroundColor:
                          dayMap.get(selectedStop.day_id)?.color || MAP_NEUTRAL,
                      }}
                    />
                    Day {dayMap.get(selectedStop.day_id)?.day_index} · 第{' '}
                    {stopIndexById.get(selectedStop.id)} 站
                  </span>
                ) : (
                  <span className="chip">想去备选池</span>
                )}
              </div>
              <h4 className="mt-1.5 truncate t-headline">{selectedStop.name}</h4>
              {selectedStop.address && (
                <p className="mt-0.5 truncate t-foot">{selectedStop.address}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectStop(null)}
              className="btn btn-sm btn-plain"
            >
              关闭
            </button>
          </div>

          {(selectedStop.closed_info || selectedStop.reservation_note || selectedStop.notes) && (
            <div className="card-quiet mt-2.5 space-y-1 p-2.5 t-foot">
              {hasPitfallWarning(selectedStop) && (
                <p className="font-medium text-[var(--danger)]">
                  提醒：{[selectedStop.closed_info, selectedStop.reservation_note]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              {selectedStop.notes && <p className="line-clamp-2">{selectedStop.notes}</p>}
            </div>
          )}

          {segToSelected && prevStopForSelected && (
            <p className="mt-2 t-cap tabular-nums">
              从「{prevStopForSelected.name}」
              {TRAVEL_MODE_META[segToSelected.travel_mode]?.label || '步行'}约{' '}
              {formatDurationSeconds(segToSelected.duration_sec)}（
              {formatDistance(segToSelected.distance_m)}）
            </p>
          )}

          <div className="mt-3 flex items-center gap-2">
            <a
              href={buildAmapNavigationUrl(
                selectedStop,
                null,
                segToSelected?.travel_mode || 'driving'
              )}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary flex-1"
            >
              <Navigation className="h-3.5 w-3.5" />
              去高德导航
            </a>
            <button
              type="button"
              onClick={() => onOpenStopDetail(selectedStop)}
              className="btn btn-secondary"
            >
              {isEditMode ? '编辑/备注' : '详情'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
