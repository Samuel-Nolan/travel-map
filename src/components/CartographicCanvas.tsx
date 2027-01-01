import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  LocateFixed,
  MapPinPlus,
  Minus,
  Navigation,
  Plus,
  Star,
} from 'lucide-react';
import type { PoiSearchResult, RouteSegment, Trip, TripDay, TripStop } from '../types';
import {
  CATEGORY_META,
  TRAVEL_MODE_META,
  buildAmapNavigationUrl,
  formatDistance,
  formatDurationSeconds,
  hasPitfallWarning,
} from '../lib/format';

interface CartographicCanvasProps {
  trip: Trip;
  days: TripDay[];
  stops: TripStop[];
  segments: RouteSegment[];
  activeTab: string; // 'wishlist' | 'all' | dayId
  selectedStopId: string | null;
  pickPinMode: boolean;
  previewPoi: PoiSearchResult | null;
  centerOffsetY: number;
  isEditMode: boolean;
  onSelectStop: (stopId: string | null) => void;
  onClearPreview: () => void;
  onPickCoordinates: (lng: number, lat: number) => void;
  onOpenStopDetail: (stop: TripStop) => void;
  onOpenAmapSettings: () => void;
}

const TILE_SIZE = 256;

// 离线画布配色：Apple 地图浅色模式（陆地极淡，水系/绿地柔和，网格几乎不可见）
const MAP_LAND = '#F2F2F7';
const MAP_WATER = '#D3E4F7';
const MAP_GRID = 'rgba(0,0,0,0.05)';
const MAP_GRID_LABEL = '#A1A1A6';
const MAP_NEUTRAL = '#8E8E93';

function lngLatToWorld(lng: number, lat: number, zoom: number) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldToLngLat(x: number, y: number, zoom: number) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return {
    lng: Number(lng.toFixed(6)),
    lat: Number(lat.toFixed(6)),
  };
}

function pickGridStep(zoom: number): number {
  if (zoom >= 15) return 0.005;
  if (zoom >= 13.5) return 0.01;
  if (zoom >= 12) return 0.02;
  if (zoom >= 10.5) return 0.05;
  return 0.1;
}

function pickNiceScaleMeters(metersPerPx: number): { meters: number; px: number; label: string } {
  const targetMeters = metersPerPx * 92;
  const candidates = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  let chosen = candidates[0];
  for (const c of candidates) {
    if (c <= targetMeters * 1.35) chosen = c;
  }
  return {
    meters: chosen,
    px: Math.max(36, Math.round(chosen / metersPerPx)),
    label: chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`,
  };
}

export const CartographicCanvas: React.FC<CartographicCanvasProps> = ({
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
  onSelectStop,
  onClearPreview,
  onPickCoordinates,
  onOpenStopDetail,
  onOpenAmapSettings,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 900, height: 680 });
  const [view, setView] = useState({
    lng: trip.center_lng,
    lat: trip.center_lat,
    zoom: 12.6,
  });
  const [hoveredStopId, setHoveredStopId] = useState<string | null>(null);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startLng: number;
    startLat: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    startLng: trip.center_lng,
    startLat: trip.center_lat,
    moved: false,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setSize({ width: el.clientWidth || 900, height: el.clientHeight || 680 });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dayMap = useMemo(() => {
    const m = new Map<string, TripDay>();
    days.forEach((d) => m.set(d.id, d));
    return m;
  }, [days]);

  const fitBounds = (targetStops: TripStop[]) => {
    const pts = targetStops.length > 0 ? targetStops : stops;
    if (pts.length === 0) {
      setView({ lng: trip.center_lng, lat: trip.center_lat, zoom: 12.4 });
      return;
    }
    if (pts.length === 1) {
      setView({ lng: pts[0].lng, lat: pts[0].lat, zoom: 14 });
      return;
    }
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const p of pts) {
      minLng = Math.min(minLng, p.lng);
      maxLng = Math.max(maxLng, p.lng);
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
    }
    const centerLng = (minLng + maxLng) / 2;
    const centerLat = (minLat + maxLat) / 2;

    const spanLng = Math.max(0.006, maxLng - minLng);
    const spanLat = Math.max(0.006, maxLat - minLat);
    const padW = Math.max(260, size.width - 150);
    const padH = Math.max(240, size.height - 170);

    const zLng = Math.log2((padW * 360) / (TILE_SIZE * spanLng));
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    const zLat = Math.log2((padH * 360 * cosLat) / (TILE_SIZE * spanLat));
    const zoom = Math.max(9.5, Math.min(15.2, Math.min(zLng, zLat) - 0.15));

    setView({ lng: centerLng, lat: centerLat, zoom });
  };

  // Refit when switching trip or switching day tab
  useEffect(() => {
    if (activeTab === 'all') {
      const initialStops = stops.filter((s) => s.day_id !== null);
      fitBounds(initialStops.length > 0 ? initialStops : stops);
      return;
    }
    if (activeTab === 'wishlist') {
      const w = stops.filter((s) => s.day_id === null);
      if (w.length > 0) fitBounds(w);
      return;
    }
    const dayStops = stops.filter((s) => s.day_id === activeTab);
    if (dayStops.length > 0) {
      fitBounds(dayStops);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id, activeTab]);

  // Smoothly bring selected stop into view
  useEffect(() => {
    if (!selectedStopId) return;
    const target = stops.find((s) => s.id === selectedStopId);
    if (!target) return;
    setView((prev) => ({
      ...prev,
      lng: target.lng,
      lat: target.lat,
      zoom: Math.max(prev.zoom, 13.4),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStopId]);

  // 预览搜索结果：跳到该点并放大（不写入行程）
  useEffect(() => {
    if (!previewPoi) return;
    setView((prev) => {
      const zoom = Math.max(prev.zoom, 16);
      if (centerOffsetY <= 0) {
        return { lng: previewPoi.lng, lat: previewPoi.lat, zoom };
      }
      // 抽屉遮住下半屏：把视图中心下移，让目标点落在可见区域中线
      const target = lngLatToWorld(previewPoi.lng, previewPoi.lat, zoom);
      const shifted = worldToLngLat(target.x, target.y + centerOffsetY, zoom);
      return { lng: shifted.lng, lat: shifted.lat, zoom };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewPoi]);

  const centerWorld = useMemo(
    () => lngLatToWorld(view.lng, view.lat, view.zoom),
    [view.lng, view.lat, view.zoom]
  );

  const project = (lng: number, lat: number) => {
    const w = lngLatToWorld(lng, lat, view.zoom);
    return {
      x: size.width / 2 + (w.x - centerWorld.x),
      y: size.height / 2 + (w.y - centerWorld.y),
    };
  };

  const unproject = (px: number, py: number) => {
    const wx = centerWorld.x + (px - size.width / 2);
    const wy = centerWorld.y + (py - size.height / 2);
    return worldToLngLat(wx, wy, view.zoom);
  };

  // Compute grid lines
  const gridLines = useMemo(() => {
    const tl = unproject(0, 0);
    const br = unproject(size.width, size.height);
    const step = pickGridStep(view.zoom);

    const vLines: { x: number; label: string }[] = [];
    const startLng = Math.floor(tl.lng / step) * step;
    for (let lng = startLng; lng <= br.lng + step; lng += step) {
      const p = project(lng, view.lat);
      if (p.x >= 56 && p.x <= size.width - 52) {
        vLines.push({ x: p.x, label: `${lng.toFixed(step < 0.01 ? 3 : 2)}°E` });
      }
    }

    const hLines: { y: number; label: string }[] = [];
    const startLat = Math.floor(br.lat / step) * step;
    for (let lat = startLat; lat <= tl.lat + step; lat += step) {
      const p = project(view.lng, lat);
      if (p.y >= 32 && p.y <= size.height - 28) {
        hLines.push({ y: p.y, label: `${lat.toFixed(step < 0.01 ? 3 : 2)}°N` });
      }
    }

    return { vLines, hLines };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, size]);

  // Scale bar calculation
  const scaleInfo = useMemo(() => {
    const metersPerPx =
      (156543.03392 * Math.cos((view.lat * Math.PI) / 180)) / Math.pow(2, view.zoom);
    return pickNiceScaleMeters(metersPerPx);
  }, [view.lat, view.zoom]);

  // Order numbers per day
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

  // Decorative West Lake polygon hint when viewing Hangzhou (purely geographic visual context)
  const cityBackdropPolygons = useMemo(() => {
    if (trip.city.includes('杭州')) {
      const westLakeCoords: [number, number][] = [
        [120.148, 30.258],
        [120.157, 30.254],
        [120.159, 30.242],
        [120.152, 30.233],
        [120.137, 30.234],
        [120.131, 30.246],
        [120.136, 30.256],
      ];
      return [
        {
          id: 'west-lake',
          label: '西湖水域',
          pts: westLakeCoords.map(([lng, lat]) => project(lng, lat)),
        },
      ];
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.city, view, size]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-map-interactive="true"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startLng: view.lng,
      startLat: view.lat,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 4) {
      dragRef.current.moved = true;
    }
    const startW = lngLatToWorld(dragRef.current.startLng, dragRef.current.startLat, view.zoom);
    const next = worldToLngLat(startW.x - dx, startW.y - dy, view.zoom);
    setView((prev) => ({ ...prev, lng: next.lng, lat: next.lat }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (!wasMoved) {
      if (pickPinMode && isEditMode) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          const picked = unproject(e.clientX - rect.left, e.clientY - rect.top);
          onPickCoordinates(picked.lng, picked.lat);
        }
      } else {
        onSelectStop(null);
        onClearPreview();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.45 : -0.45;
    setView((prev) => ({
      ...prev,
      zoom: Math.max(8, Math.min(17, Number((prev.zoom + delta).toFixed(2)))),
    }));
  };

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

  const activeDayStops = useMemo(() => {
    if (activeTab === 'all') return stops;
    if (activeTab === 'wishlist') return stops.filter((s) => s.day_id === null);
    return stops.filter((s) => s.day_id === activeTab);
  }, [activeTab, stops]);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      style={{ backgroundColor: MAP_LAND }}
      className={`relative h-full w-full overflow-hidden select-none ${
        pickPinMode && isEditMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
      }`}
    >
      {/* Cartographic SVG Layer */}
      <svg
        width={size.width}
        height={size.height}
        className="pointer-events-none absolute inset-0"
      >
        <rect width={size.width} height={size.height} fill={MAP_LAND} />

        {/* Coordinate Grid */}
        {gridLines.vLines.map((line, i) => (
          <g key={`v-${i}`}>
            <line
              x1={line.x}
              y1={0}
              x2={line.x}
              y2={size.height}
              stroke={MAP_GRID}
              strokeWidth={1}
            />
            <text
              x={line.x + 4}
              y={14}
              fontSize="10"
              fill={MAP_GRID_LABEL}
              className="tabular-nums"
            >
              {line.label}
            </text>
          </g>
        ))}
        {gridLines.hLines.map((line, i) => (
          <g key={`h-${i}`}>
            <line
              x1={0}
              y1={line.y}
              x2={size.width}
              y2={line.y}
              stroke={MAP_GRID}
              strokeWidth={1}
            />
            <text
              x={8}
              y={line.y - 4}
              fontSize="10"
              fill={MAP_GRID_LABEL}
              className="tabular-nums"
            >
              {line.label}
            </text>
          </g>
        ))}

        {/* Geographic Context Polygon (e.g. West Lake) */}
        {cityBackdropPolygons.map((poly) => {
          const d = poly.pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ') + ' Z';
          const cx = poly.pts.reduce((a, p) => a + p.x, 0) / poly.pts.length;
          const cy = poly.pts.reduce((a, p) => a + p.y, 0) / poly.pts.length;
          return (
            <g key={poly.id}>
              <path d={d} fill={MAP_WATER} />
              <text
                x={cx}
                y={cy}
                textAnchor="middle"
                fontSize="12"
                fontWeight={500}
                fill="var(--ink-3)"
                letterSpacing="0.12em"
              >
                {poly.label}
              </text>
            </g>
          );
        })}

        {/* Route Segments */}
        {segments.map((seg) => {
          const day = dayMap.get(seg.day_id);
          const color = day?.color || MAP_NEUTRAL;
          const isFocusedDay = activeTab === 'all' || activeTab === seg.day_id;
          const pts =
            seg.polyline.length >= 2
              ? seg.polyline.map(([lng, lat]) => project(lng, lat))
              : [];
          if (pts.length < 2) return null;

          const pathD = pts
            .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(' ');
          const mid = pts[Math.floor(pts.length / 2)];
          const strokeWidth = isFocusedDay ? 5 : 4;

          return (
            <g key={seg.id} opacity={isFocusedDay ? 1 : 0.28}>
              {/* 白色描边垫底：让彩色路线在浅底上保持干净 */}
              <path
                d={pathD}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={strokeWidth + 3}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={pathD}
                fill="none"
                stroke={color}
                strokeWidth={strokeWidth}
                strokeDasharray={seg.travel_mode === 'walking' ? '6 5' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {isFocusedDay && (
                <g transform={`translate(${mid.x},${mid.y})`}>
                  <circle r="5" fill="#FFFFFF" stroke={color} strokeWidth="2.5" />
                </g>
              )}
            </g>
          );
        })}
      </svg>

      {/* Interactive Pin Layer */}
      {stops.map((stop) => {
        const pos = project(stop.lng, stop.lat);
        if (pos.x < -60 || pos.y < -60 || pos.x > size.width + 60 || pos.y > size.height + 60) {
          return null;
        }

        const day = stop.day_id ? dayMap.get(stop.day_id) : null;
        const orderNum = stopIndexById.get(stop.id);
        const isWishlist = !stop.day_id;
        const isSelected = stop.id === selectedStopId;
        const isHovered = stop.id === hoveredStopId;
        const isRelevant =
          activeTab === 'all' ||
          (activeTab === 'wishlist' && isWishlist) ||
          activeTab === stop.day_id ||
          (isWishlist && activeTab !== 'wishlist');

        const badgeColor = day ? day.color : MAP_NEUTRAL;
        const showLabel = isSelected || isHovered || (!isWishlist && (activeTab === stop.day_id || activeTab === 'all'));

        return (
          <button
            key={stop.id}
            type="button"
            data-map-interactive="true"
            onClick={(e) => {
              e.stopPropagation();
              onSelectStop(stop.id);
            }}
            onMouseEnter={() => setHoveredStopId(stop.id)}
            onMouseLeave={() => setHoveredStopId(null)}
            style={{
              left: `${pos.x}px`,
              top: `${pos.y}px`,
              opacity: isRelevant ? 1 : 0.45,
            }}
            className={`absolute h-6.5 w-6.5 -translate-x-1/2 -translate-y-1/2 transition-transform duration-150 focus:outline-none ${
              isSelected ? 'z-30 scale-115' : isHovered ? 'z-25 scale-105' : isWishlist ? 'z-10' : 'z-20'
            }`}
            title={stop.name}
          >
            {isSelected && (
              <span
                style={{ borderColor: badgeColor }}
                className="absolute -inset-2 rounded-full border-2 opacity-40 animate-ping"
              />
            )}
            {isWishlist ? (
              <span style={{ backgroundColor: MAP_NEUTRAL }} className="pin-badge h-full w-full">
                <Star className="h-3 w-3 fill-current" />
              </span>
            ) : (
              <span style={{ backgroundColor: badgeColor }} className="pin-badge h-full w-full">
                {orderNum}
              </span>
            )}

            {/* 标签绝对定位在徽标下方：按钮尺寸必须等于徽标，-translate-1/2 才能让徽标中心落在坐标点 */}
            {showLabel && (
              <span
                data-selected={isSelected ? 'true' : undefined}
                className="pin-label absolute top-full left-1/2 mt-1 max-w-36 -translate-x-1/2 truncate"
              >
                {stop.name}
              </span>
            )}
          </button>
        );
      })}

      {/* 搜索结果预览标记（尚未加入行程） */}
      {previewPoi &&
        (() => {
          const pos = project(previewPoi.lng, previewPoi.lat);
          return (
            <div
              style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
              className="pointer-events-none absolute z-40 -translate-x-1/2 -translate-y-1/2"
            >
              <span className="absolute -inset-2 rounded-full bg-[var(--accent)] opacity-30 animate-ping" />
              <span
                style={{
                  width: '30px',
                  height: '30px',
                  backgroundColor: 'var(--accent)',
                  boxShadow: '0 0 0 3px var(--surface), 0 4px 14px rgba(0,0,0,.3)',
                }}
                className="pin-badge relative"
              />
              <span
                data-selected="true"
                className="pin-label absolute top-full left-1/2 mt-1 max-w-40 -translate-x-1/2 truncate"
              >
                {previewPoi.name}
              </span>
            </div>
          );
        })()}

      {/* Pick Pin Banner */}
      {pickPinMode && isEditMode && (
        <div
          data-map-interactive="true"
          className="toast-island absolute top-3 left-1/2 z-30 -translate-x-1/2"
        >
          <MapPinPlus className="h-4 w-4" />
          <span>点击地图任意位置即可打点添加新地点</span>
        </div>
      )}

      {/* Map Controls (Top Right) */}
      <div
        data-map-interactive="true"
        className="absolute top-3 right-3 z-20 flex flex-col gap-1.5"
      >
        <button
          type="button"
          onClick={() =>
            setView((prev) => ({ ...prev, zoom: Math.min(17, prev.zoom + 0.8) }))
          }
          className="map-control"
          title="放大"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() =>
            setView((prev) => ({ ...prev, zoom: Math.max(8, prev.zoom - 0.8) }))
          }
          className="map-control"
          title="缩小"
        >
          <Minus className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => fitBounds(activeDayStops)}
          className="map-control"
          title="缩放查看全部路线"
        >
          <LocateFixed className="h-4 w-4" />
        </button>

        <div className="map-control text-[var(--ink-2)]" title="正北方向">
          <Compass className="h-4 w-4" />
        </div>
      </div>

      {/* Scale Bar & Mode Badge */}
      <div
        data-map-interactive="true"
        className="absolute top-3 left-3 sm:top-auto sm:bottom-3 z-20 flex flex-col items-start gap-1.5"
      >
        <div className="card flex items-center gap-2 px-2.5 py-1 t-cap text-[var(--ink-2)]">
          <span
            style={{ width: `${scaleInfo.px}px` }}
            className="inline-block h-1.5 border-b-2 border-l-2 border-r-2 border-[var(--ink-2)]"
          />
          <span className="tabular-nums font-medium">{scaleInfo.label}</span>
        </div>

        <button
          type="button"
          onClick={onOpenAmapSettings}
          className="card hidden sm:inline-flex cursor-pointer px-2.5 py-1 t-cap text-[var(--ink-2)] hover:text-[var(--accent)]"
        >
          离线矢量路书画布（已就绪）· 点击配置高德实景 Key
        </button>
      </div>

      {/* Selected Stop Map Floating Card */}
      {selectedStop && (
        <div
          data-map-interactive="true"
          className="card shadow-[var(--shadow-pop)] absolute bottom-3 right-3 left-3 sm:left-auto sm:w-85 z-30 p-3.5"
        >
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
