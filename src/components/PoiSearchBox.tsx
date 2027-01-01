import React, { useEffect, useRef, useState } from 'react';
import { Loader2, MapPinPlus, Plus, Search, X } from 'lucide-react';
import type { PoiSearchResult, TripDay } from '../types';
import { api } from '../lib/api';
import { searchWithAmapJs } from '../lib/amap';
import { CATEGORY_META } from '../lib/format';

interface PoiSearchBoxProps {
  city: string;
  days: TripDay[];
  activeDayId: string | null;
  isEditMode: boolean;
  pickPinMode: boolean;
  amapInstance: any | null;
  onTogglePickPin: () => void;
  onAddPoi: (poi: PoiSearchResult, targetDayId: string | null) => Promise<void>;
  onRequireUnlock: () => void;
  previewPoi: PoiSearchResult | null;
  onPreviewPoi: (poi: PoiSearchResult | null) => void;
}

export const PoiSearchBox: React.FC<PoiSearchBoxProps> = ({
  city,
  days,
  activeDayId,
  isEditMode,
  pickPinMode,
  amapInstance,
  onTogglePickPin,
  onAddPoi,
  onRequireUnlock,
  previewPoi,
  onPreviewPoi,
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<PoiSearchResult[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // 500ms debounced search (saves personal AMap 5,000/month search quota!)
  useEffect(() => {
    const trimmed = query.trim();
    if (!open && !trimmed) return;

    const timer = window.setTimeout(async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        // 1. Check backend SQLite cache / builtin / AMap Web Service first!
        const res = await api.searchPoi(trimmed, city);
        if (res.cached && res.results.length > 0) {
          setResults(res.results);
          setSourceLabel('SQLite 缓存命中（0 配额消耗）');
          return;
        }

        // 2. If user typed a keyword and AMap JS SDK is active and backend didn't already query AMap Web API
        if (trimmed && amapInstance && res.source === 'builtin') {
          try {
            const amapResults = await searchWithAmapJs(amapInstance, trimmed, city);
            if (amapResults.length > 0) {
              setResults(amapResults);
              setSourceLabel('高德搜索（已同步缓存到本地）');
              api.cachePoiSearch(trimmed, city, amapResults).catch(() => {});
              return;
            }
          } catch {
            // Fall back cleanly to builtin results
          }
        }

        setResults(res.results);
        setSourceLabel(
          res.source === 'amap-web'
            ? '高德 Web 搜索（已缓存）'
            : trimmed
              ? '内置示例景点库'
              : `${city} 热门推荐点位`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '搜索出错');
      } finally {
        setLoading(false);
      }
    }, trimmed ? 500 : 80);

    return () => window.clearTimeout(timer);
  }, [query, city, open, amapInstance]);

  const handleAdd = async (poi: PoiSearchResult, targetDayId: string | null) => {
    if (!isEditMode) {
      onRequireUnlock();
      return;
    }
    await onAddPoi(poi, targetDayId);
    setOpen(false);
    setQuery('');
  };

  const defaultDay = activeDayId ? days.find((d) => d.id === activeDayId) : days[0];

  return (
    <div ref={wrapperRef} className="relative">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" />
          <input
            type="text"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            placeholder={`搜索${city}景点、餐厅、咖啡馆...`}
            className="field pl-9 pr-8"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setResults([]);
              }}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-3)] hover:bg-[var(--fill)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            if (!isEditMode) {
              onRequireUnlock();
              return;
            }
            onTogglePickPin();
          }}
          className={`btn btn-sm shrink-0 ${
            pickPinMode && isEditMode ? 'btn-primary' : 'btn-secondary'
          }`}
          title="在地图上手动点选一个位置打点"
        >
          <MapPinPlus className="h-4 w-4" />
          <span className="hidden sm:inline">{pickPinMode ? '取消选点' : '地图选点'}</span>
        </button>
      </div>

      {open && (
        <div className="absolute right-0 left-0 top-11 z-40 max-h-[340px] overflow-y-auto card p-2 shadow-[var(--shadow-pop)] thin-scroll">
          <div className="t-foot flex items-center justify-between px-2 py-1">
            <span>{loading ? '正在检索（500ms 防抖保护）...' : sourceLabel || '输入地点关键词'}</span>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ink-2)]" />}
            {!loading && results.length > 0 && (
              <span className="t-cap text-[var(--ink-3)]">点击地点在地图上定位</span>
            )}
          </div>

          {errorMsg && <p className="t-foot px-2 py-2 text-[var(--danger)]">{errorMsg}</p>}

          {!loading && results.length === 0 && !errorMsg && (
            <div className="t-foot px-3 py-5 text-center">
              <p>未找到匹配的地点</p>
              <p className="t-cap mt-1">
                可使用右侧「地图选点」直接打点，或在右上角配置高德 Key 解锁全国 POI 搜索
              </p>
            </div>
          )}

          <div className="space-y-1">
            {results.map((poi) => {
              const cat = CATEGORY_META[poi.category] || CATEGORY_META.scenic;
              const isPreview = previewPoi?.poi_id === poi.poi_id;
              return (
                <div
                  key={`${poi.poi_id}-${poi.name}`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isPreview}
                  title="点击在地图上定位这个地点"
                  onClick={() => onPreviewPoi(poi)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPreviewPoi(poi);
                    }
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-m)] px-2.5 py-2 hover:bg-[var(--fill)] ${
                    isPreview ? 'bg-[var(--fill)] ring-1 ring-[var(--accent)]' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className={cat.bg}>
                        <span className="chip-dot" style={{ backgroundColor: cat.dot }} />
                        {cat.label}
                      </span>
                      <span className="t-body truncate font-medium">{poi.name}</span>
                    </div>
                    {poi.address && <p className="t-foot mt-0.5 truncate">{poi.address}</p>}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAdd(poi, null);
                      }}
                      className="btn btn-secondary btn-sm"
                    >
                      + 备选池
                    </button>
                    {defaultDay && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdd(poi, defaultDay.id);
                        }}
                        className="btn btn-primary btn-sm"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Day {defaultDay.day_index}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
