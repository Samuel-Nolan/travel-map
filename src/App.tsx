import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Compass,
  KeyRound,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Share2,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react';
import type {
  AmapClientSettings,
  AppConfig,
  PoiSearchResult,
  RouteSegment,
  StopCategory,
  StopPhoto,
  TravelMode,
  TripDay,
  TripPayload,
  TripStop,
  TripSummary,
} from './types';
import { api, getStoredEditToken, saveStoredEditToken } from './lib/api';
import {
  computeAmapRoute,
  loadAmapClientSettings,
  resolveAmapCredentials,
  saveAmapClientSettings,
} from './lib/amap';
import { formatDistance, formatDurationSeconds } from './lib/format';
import { compressImageFile } from './lib/image';
import { HomePage } from './components/HomePage';
import { MapCanvas } from './components/MapCanvas';
import { PoiSearchBox } from './components/PoiSearchBox';
import { SegmentConnector, StopCard } from './components/StopCard';
import {
  AmapSettingsModal,
  type DraftPin,
  DayEditorModal,
  NewTripModal,
  ShareForkModal,
  StopEditorModal,
  TripEditorModal,
  UnlockModal,
} from './components/Modals';

function getSlugFromLocation(): string {
  const m = window.location.pathname.match(/^\/trip\/([^/]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

export function App() {
  const [serverConfig, setServerConfig] = useState<AppConfig | null>(null);
  const [clientSettings, setClientSettings] = useState<AmapClientSettings>(() =>
    loadAmapClientSettings()
  );
  const [amapInstance, setAmapInstance] = useState<any | null>(null);

  const [tripsList, setTripsList] = useState<TripSummary[]>([]);
  const [currentSlug, setCurrentSlug] = useState<string>(() => getSlugFromLocation());
  const [payload, setPayload] = useState<TripPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  const [editToken, setEditToken] = useState('');
  const [activeTab, setActiveTab] = useState<string>('all'); // 'all' | 'wishlist' | dayId
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [pickPinMode, setPickPinMode] = useState(false);
  const [previewPoi, setPreviewPoi] = useState<PoiSearchResult | null>(null);
  const [computingSegId, setComputingSegId] = useState<string | null>(null);
  const [reorderingDays, setReorderingDays] = useState(false);
  const [draggingDayId, setDraggingDayId] = useState<string | null>(null);
  const [dropTargetDayId, setDropTargetDayId] = useState<string | null>(null);

  // Mobile drawer state: 'peek' | 'half' | 'full'
  const [sheetState, setSheetState] = useState<'peek' | 'half' | 'full'>('half');

  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));

  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 移动端抽屉盖住地图下半屏：预览跳转时把地图中心上移到可见区域中线
  const mapCenterOffsetY = useMemo(() => {
    if (viewport.width >= 768) return 0;
    const sheetPx =
      sheetState === 'peek'
        ? 118
        : sheetState === 'half'
          ? viewport.height * 0.38
          : viewport.height * 0.85;
    return Math.round(sheetPx / 2);
  }, [viewport, sheetState]);

  // Modals
  const [showUnlock, setShowUnlock] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showNewTrip, setShowNewTrip] = useState(false);
  const [showAmapSettings, setShowAmapSettings] = useState(false);
  const [showTripEditor, setShowTripEditor] = useState(false);
  const [editingDay, setEditingDay] = useState<TripDay | null>(null);
  const [editingStop, setEditingStop] = useState<TripStop | null>(null);
  const [draftPin, setDraftPin] = useState<DraftPin | null>(null);

  const [toast, setToast] = useState<{ msg: string; undo?: boolean } | null>(null);
  const [undoing, setUndoing] = useState(false);

  const notify = useCallback((msg: string, options?: { undo?: boolean }) => {
    setToast({ msg, undo: options?.undo });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.undo ? 8000 : 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Listen to browser back/forward navigation
  useEffect(() => {
    const onPop = () => {
      const slug = getSlugFromLocation();
      setCurrentSlug(slug);
      if (!slug) setLoading(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Load config & trips list on startup
  const refreshTripsList = useCallback(async () => {
    const res = await api.listTrips();
    setTripsList(res.trips);
    return res.trips;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg] = await Promise.all([api.getConfig(), refreshTripsList()]);
        if (cancelled) return;
        setServerConfig(cfg);
        // 没有 slug 时停留在首页，由用户选择城市路书
        if (!currentSlug) setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setPageError(err instanceof Error ? err.message : '初始化失败');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load active trip payload whenever currentSlug changes
  useEffect(() => {
    if (!currentSlug) return;
    let cancelled = false;
    setLoading(true);
    setPageError('');
    setSelectedStopId(null);
    setPickPinMode(false);
    setPreviewPoi(null);
    setDraggingDayId(null);
    setDropTargetDayId(null);
    setEditToken(getStoredEditToken(currentSlug));

    api
      .getTrip(currentSlug)
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        setActiveTab(data.days[0]?.id || 'wishlist');
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setPageError(err instanceof Error ? err.message : '加载行程失败');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentSlug]);

  const navigateToTrip = (slug: string, push = true) => {
    setCurrentSlug(slug);
    const url = `/trip/${encodeURIComponent(slug)}`;
    if (push) {
      window.history.pushState(null, '', url);
    } else {
      window.history.replaceState(null, '', url);
    }
  };

  const navigateHome = () => {
    setCurrentSlug('');
    setPayload(null);
    setPageError('');
    setLoading(false);
    setSelectedStopId(null);
    setPickPinMode(false);
    setPreviewPoi(null);
    window.history.pushState(null, '', '/');
  };

  // 支持 /trip/chongqing 这样的城市短链：命中后替换成真实 slug，旧分享链接照常可用
  useEffect(() => {
    if (!currentSlug || !serverConfig || tripsList.length === 0) return;
    if (tripsList.some((t) => t.slug === currentSlug)) return;
    const match = tripsList.find(
      (t) => serverConfig.citySlugs?.[t.city] === currentSlug.toLowerCase()
    );
    if (match) navigateToTrip(match.slug, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSlug, serverConfig, tripsList]);

  const isEditMode = Boolean(editToken);

  const handleAuthError = (err: unknown) => {
    // requestJson 抛出的 Error 上挂了 status，用运行时收窄读取，避免未校验的类型断言
    const status =
      err instanceof Error && 'status' in err && typeof err.status === 'number'
        ? err.status
        : undefined;
    if (status === 401 && currentSlug) {
      saveStoredEditToken(currentSlug, '');
      setEditToken('');
      setShowUnlock(true);
      notify('编辑暗号已失效，请重新输入');
      return true;
    }
    notify(err instanceof Error ? err.message : '操作失败');
    return false;
  };

  const handleUnlock = async (passcode: string) => {
    if (!payload) return;
    const res = await api.unlockTrip(payload.trip.slug, passcode);
    saveStoredEditToken(payload.trip.slug, res.editToken);
    setEditToken(res.editToken);
    notify('已解锁协作编辑模式');
  };

  const handleLockReadOnly = () => {
    if (!payload) return;
    saveStoredEditToken(payload.trip.slug, '');
    setEditToken('');
    setPickPinMode(false);
    setDraggingDayId(null);
    setDropTargetDayId(null);
    notify('已切换回只读分享视角');
  };

  const handleCreateTrip = async (form: {
    title: string;
    city: string;
    description: string;
    daysCount: number;
    passcode: string;
  }) => {
    const created = await api.createTrip(form);
    saveStoredEditToken(created.trip.slug, created.editToken);
    setEditToken(created.editToken);
    setPayload(created);
    await refreshTripsList();
    navigateToTrip(created.trip.slug);
    setActiveTab(created.days[0]?.id || 'wishlist');
    notify(`已创建「${created.trip.title}」`);
  };

  const handleForkTrip = async (title: string, passcode: string) => {
    if (!payload) return;
    const forked = await api.forkTrip(payload.trip.slug, { title, passcode });
    saveStoredEditToken(forked.trip.slug, forked.editToken);
    setEditToken(forked.editToken);
    setPayload(forked);
    await refreshTripsList();
    navigateToTrip(forked.trip.slug);
    setActiveTab(forked.days[0]?.id || 'wishlist');
    notify('已为你复制一份独立路书');
  };

  const handleAddPoi = async (poi: PoiSearchResult, targetDayId: string | null) => {
    if (!payload) return;
    try {
      const next = await api.addStop(
        payload.trip.slug,
        {
          day_id: targetDayId,
          poi_id: poi.poi_id,
          name: poi.name,
          address: poi.address,
          lng: poi.lng,
          lat: poi.lat,
          category: poi.category,
          stay_minutes: poi.stay_minutes,
          closed_info: poi.closed_info,
          reservation_note: poi.reservation_note,
          notes: poi.notes,
        },
        editToken
      );
      setPayload(next);
      setSelectedStopId(next.createdStopId);
      setPreviewPoi(null);
      setActiveTab(targetDayId || 'wishlist');
      await refreshTripsList();
      notify(targetDayId ? `已加入行程并连线` : `已加入想去备选池`);
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleSaveStopModal = async (form: {
    id?: string;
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
  }) => {
    if (!payload) return;
    try {
      if (form.id) {
        const next = await api.updateStop(payload.trip.slug, form.id, form, editToken);
        setPayload(next);
        notify('已保存地点详情');
      } else {
        const next = await api.addStop(payload.trip.slug, form, editToken);
        setPayload(next);
        setSelectedStopId(next.createdStopId);
        setActiveTab(form.day_id || 'wishlist');
        await refreshTripsList();
        notify('已添加新地点到地图');
      }
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  };

  const handleUploadStopPhotos = async (stopId: string, files: File[]) => {
    if (!payload) return;
    try {
      for (const file of files) {
        const blob = await compressImageFile(file);
        const next = await api.uploadStopPhoto(payload.trip.slug, stopId, blob, editToken);
        setPayload(next);
      }
      notify(`已上传 ${files.length} 张图片`);
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  };

  const handleDeleteStopPhoto = async (stopId: string, photoId: string) => {
    if (!payload) return;
    try {
      const next = await api.deleteStopPhoto(payload.trip.slug, stopId, photoId, editToken);
      setPayload(next);
      notify('已删除图片', { undo: next.undo.count > 0 });
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  };

  const handleSetStopCoverPhoto = async (stopId: string, photoId: string) => {
    if (!payload) return;
    try {
      const next = await api.setStopPhotoCover(payload.trip.slug, stopId, photoId, editToken);
      setPayload(next);
      notify('已设为封面');
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  };

  const handleUndo = async (force = false) => {
    if (!payload || undoing) return;
    setUndoing(true);
    try {
      const next = await api.undoTrip(payload.trip.slug, editToken, force);
      setPayload(next);
      setSelectedStopId(null);
      setActiveTab(next.days[0]?.id || 'wishlist');
      await refreshTripsList();
      notify(`已撤销：${next.restoredLabel}`);
    } catch (err) {
      const status =
        err instanceof Error && 'status' in err && typeof err.status === 'number'
          ? err.status
          : undefined;
      if (status === 409 && !force) {
        if (window.confirm('撤销会丢弃这次删除之后的其他修改，确定继续吗？')) {
          await handleUndo(true);
        }
        return;
      }
      handleAuthError(err);
    } finally {
      setUndoing(false);
    }
  };

  const handleDeleteStop = async (stop: TripStop) => {
    if (!payload) return;
    try {
      const next = await api.deleteStop(payload.trip.slug, stop.id, editToken);
      setPayload(next);
      if (selectedStopId === stop.id) setSelectedStopId(null);
      await refreshTripsList();
      notify(`已移除「${stop.name}」`, { undo: next.undo.count > 0 });
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleAssignDay = async (stop: TripStop, targetDayId: string | null) => {
    if (!payload) return;
    try {
      const next = await api.updateStop(
        payload.trip.slug,
        stop.id,
        { day_id: targetDayId },
        editToken
      );
      setPayload(next);
      notify(targetDayId ? '已排入日程并重算路线' : '已移回备选池');
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleMoveStopOrder = async (dayId: string, orderedIds: string[], index: number, delta: -1 | 1) => {
    if (!payload) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= orderedIds.length) return;
    const copy = [...orderedIds];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    try {
      const next = await api.reorderStops(
        payload.trip.slug,
        { day_id: dayId, orderedStopIds: copy },
        editToken
      );
      setPayload(next);
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleComputeAmapSegment = async (seg: RouteSegment, overrideMode?: TravelMode) => {
    if (!payload || !amapInstance) return;
    const fromStop = payload.stops.find((s) => s.id === seg.from_stop_id);
    const toStop = payload.stops.find((s) => s.id === seg.to_stop_id);
    if (!fromStop || !toStop) return;
    const mode = overrideMode || seg.travel_mode;

    setComputingSegId(seg.id);
    try {
      const computed = await computeAmapRoute(
        amapInstance,
        fromStop,
        toStop,
        mode,
        payload.trip.city
      );
      if (computed) {
        const next = await api.updateSegment(
          payload.trip.slug,
          seg.id,
          {
            travel_mode: mode,
            distance_m: computed.distance_m,
            duration_sec: computed.duration_sec,
            polyline: computed.polyline,
            source: 'amap',
          },
          editToken
        );
        setPayload(next);
        notify('已使用高德算路并缓存路径到 SQLite');
      } else {
        notify('高德算路未返回路径，保留距离估算');
      }
    } catch (err) {
      handleAuthError(err);
    } finally {
      setComputingSegId(null);
    }
  };

  const handleChangeSegmentMode = async (seg: RouteSegment, mode: TravelMode) => {
    if (!payload) return;
    try {
      if (amapInstance) {
        await handleComputeAmapSegment(seg, mode);
        return;
      }
      const next = await api.updateSegment(
        payload.trip.slug,
        seg.id,
        { travel_mode: mode },
        editToken
      );
      setPayload(next);
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleAddDay = async () => {
    if (!payload) return;
    try {
      const next = await api.addDay(payload.trip.slug, {}, editToken);
      setPayload(next);
      const added = next.days[next.days.length - 1];
      if (added) setActiveTab(added.id);
      await refreshTripsList();
      notify('已新增一天行程');
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleDeleteDay = async (dayId: string) => {
    if (!payload || payload.days.length <= 1) return;
    try {
      const next = await api.deleteDay(payload.trip.slug, dayId, editToken);
      setPayload(next);
      setActiveTab(next.days[0]?.id || 'wishlist');
      await refreshTripsList();
      notify('已移除该天，原站点已退回备选池', { undo: next.undo.count > 0 });
    } catch (err) {
      handleAuthError(err);
    }
  };

  const handleSaveTripInfo = async (form: {
    title: string;
    description: string;
    orderedDayIds?: string[];
  }) => {
    if (!payload) return;
    try {
      let next = await api.updateTrip(
        payload.trip.slug,
        { title: form.title, description: form.description },
        editToken
      );
      setPayload(next);
      if (form.orderedDayIds) {
        next = await api.reorderDays(
          payload.trip.slug,
          { orderedDayIds: form.orderedDayIds },
          editToken
        );
        setPayload(next);
      }
      await refreshTripsList();
      notify(form.orderedDayIds ? '已更新路书信息与日程顺序' : '已更新路书标题与简介');
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  };

  const handleSaveDayInfo = async (
    dayId: string,
    form: { title: string; summary: string }
  ) => {
    if (!payload) return;
    try {
      const next = await api.updateDay(payload.trip.slug, dayId, form, editToken);
      setPayload(next);
      notify('已更新当天简介');
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  };

  // 整天连同站点、已算路线一起重排，只重排 day_index（默认主题序号同步更新）
  const applyDayOrder = async (orderedDayIds: string[], toastMsg: string) => {
    if (!payload || reorderingDays) return;
    setReorderingDays(true);
    try {
      const next = await api.reorderDays(payload.trip.slug, { orderedDayIds }, editToken);
      setPayload(next);
      notify(toastMsg);
    } catch (err) {
      handleAuthError(err);
    } finally {
      setReorderingDays(false);
    }
  };

  const handleMoveDayOrder = async (dayId: string, delta: -1 | 1) => {
    if (!payload || reorderingDays) return;
    const idx = payload.days.findIndex((d) => d.id === dayId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= payload.days.length) return;
    const orderedDayIds = payload.days.map((d) => d.id);
    const [moved] = orderedDayIds.splice(idx, 1);
    orderedDayIds.splice(nextIdx, 0, moved);
    await applyDayOrder(
      orderedDayIds,
      `已把 Day ${idx + 1} 与 Day ${nextIdx + 1} 的行程互换`
    );
  };

  const handleDropDayOnDay = async (sourceDayId: string, targetDayId: string) => {
    if (!payload || reorderingDays || sourceDayId === targetDayId) return;
    const fromIdx = payload.days.findIndex((d) => d.id === sourceDayId);
    const toIdx = payload.days.findIndex((d) => d.id === targetDayId);
    if (fromIdx < 0 || toIdx < 0) return;
    const orderedDayIds = payload.days.map((d) => d.id);
    const [moved] = orderedDayIds.splice(fromIdx, 1);
    orderedDayIds.splice(toIdx, 0, moved);
    const toastMsg =
      Math.abs(fromIdx - toIdx) === 1
        ? `已把 Day ${fromIdx + 1} 与 Day ${toIdx + 1} 的行程互换`
        : `已把 Day ${fromIdx + 1} 移至 Day ${toIdx + 1}，站点与路线同步调整`;
    await applyDayOrder(orderedDayIds, toastMsg);
  };

  const handlePickCoordinates = useCallback(
    (lng: number, lat: number, resolvedAddress?: string) => {
      if (!payload) return;
      const defaultDayId =
        activeTab !== 'all' && activeTab !== 'wishlist' ? activeTab : null;
      setDraftPin({ lng, lat, address: resolvedAddress, defaultDayId });
      setPickPinMode(false);
    },
    [activeTab, payload]
  );

  const activeDay = useMemo(
    () => payload?.days.find((d) => d.id === activeTab) || null,
    [payload, activeTab]
  );

  const wishlistStops = useMemo(
    () =>
      (payload?.stops || [])
        .filter((s) => s.day_id === null)
        .sort((a, b) => a.sort_order - b.sort_order),
    [payload]
  );

  const stopsByDay = useMemo(() => {
    const map = new Map<string, TripStop[]>();
    if (!payload) return map;
    for (const day of payload.days) {
      map.set(
        day.id,
        payload.stops
          .filter((s) => s.day_id === day.id)
          .sort((a, b) => a.sort_order - b.sort_order)
      );
    }
    return map;
  }, [payload]);

  const segmentsByPair = useMemo(() => {
    const map = new Map<string, RouteSegment>();
    for (const seg of payload?.segments || []) {
      map.set(`${seg.from_stop_id}::${seg.to_stop_id}`, seg);
    }
    return map;
  }, [payload]);

  // 后端已按「封面优先 + sort_order」排好序，这里只做分组
  const photosByStop = useMemo(() => {
    const map = new Map<string, StopPhoto[]>();
    for (const photo of payload?.photos || []) {
      const list = map.get(photo.stop_id);
      if (list) list.push(photo);
      else map.set(photo.stop_id, [photo]);
    }
    return map;
  }, [payload]);

  const amapCreds = useMemo(
    () => resolveAmapCredentials(serverConfig, clientSettings),
    [serverConfig, clientSettings]
  );

  const pendingScrollStopId = useRef<string | null>(null);

  const scrollListToStop = useCallback((stopId: string) => {
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelectorAll<HTMLElement>(`[data-stop-id="${stopId}"]`)
        .forEach((node) => node.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // 选中站点（地图点击或列表点击）时让列表滚到对应卡片；不在当前标签页时先切过去
  useEffect(() => {
    if (!selectedStopId || !payload) return;
    const stop = payload.stops.find((s) => s.id === selectedStopId);
    if (!stop) return;

    // 总览只列出已排进日程的站点，备选池站点在总览里没有可滚动条目
    const visibleInTab =
      activeTab === 'wishlist'
        ? stop.day_id === null
        : activeTab === 'all'
          ? stop.day_id !== null
          : activeTab === stop.day_id;
    if (!visibleInTab) {
      pendingScrollStopId.current = selectedStopId;
      setActiveTab(stop.day_id || 'wishlist');
      return;
    }
    return scrollListToStop(selectedStopId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStopId, scrollListToStop]);

  // 标签页切换后补一次滚动（仅当切换是由选中站点引起的；手动切标签页不滚动）
  useEffect(() => {
    const stopId = pendingScrollStopId.current;
    if (!stopId) return;
    pendingScrollStopId.current = null;
    return scrollListToStop(stopId);
  }, [activeTab, scrollListToStop]);

  // compact：手机抽屉半开/收起时压缩头部（省掉城市标签与简介），把高度让给站点列表
  const renderItineraryPanelContent = (compact = false) => {
    if (!payload) return null;

    return (
      <div className="flex h-full flex-col">
        {/* Trip Summary & Search */}
        <div
          className={`shrink-0 bg-white ${
            compact ? 'space-y-2 px-4 pt-3 pb-2' : 'space-y-3 px-5 pt-5 pb-3'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {!compact && (
                <div className="flex items-center gap-1.5">
                  <span className="chip chip-accent">{payload.trip.city}</span>
                  {payload.trip.forked_from && (
                    <span className="chip">克隆自 {payload.trip.forked_from}</span>
                  )}
                </div>
              )}
              <h1 className={`${compact ? '' : 'mt-2 '}truncate t-title`}>
                {payload.trip.title}
              </h1>
              {!compact && payload.trip.description && (
                <p className="mt-1 line-clamp-2 t-foot">{payload.trip.description}</p>
              )}
            </div>
            {isEditMode && (
              <button
                type="button"
                onClick={() => setShowTripEditor(true)}
                className="btn btn-icon btn-sm shrink-0 text-[var(--ink-2)]"
                title="编辑路书标题与简介"
                aria-label="编辑路书标题与简介"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
          </div>

          <PoiSearchBox
            city={payload.trip.city}
            days={payload.days}
            activeDayId={activeDay?.id || null}
            isEditMode={isEditMode}
            pickPinMode={pickPinMode}
            amapInstance={amapInstance}
            onTogglePickPin={() => setPickPinMode((v) => !v)}
            onAddPoi={handleAddPoi}
            onRequireUnlock={() => setShowUnlock(true)}
            previewPoi={previewPoi}
            onPreviewPoi={setPreviewPoi}
          />

          {/* Day + Wishlist Tabs */}
          <div
            role="tablist"
            aria-label="行程视图"
            className="segmented max-w-full overflow-x-auto thin-scroll"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'all'}
              onClick={() => setActiveTab('all')}
              className="segmented-item shrink-0"
            >
              总览
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'wishlist'}
              onClick={() => setActiveTab('wishlist')}
              className="segmented-item shrink-0 tabular-nums"
            >
              <Star className="h-3 w-3 fill-current" />
              <span>备选池 ({wishlistStops.length})</span>
            </button>

            {payload.days.map((day) => {
              const isSelected = activeTab === day.id;
              const canMoveDay = isEditMode && payload.days.length > 1;
              const isDragging = draggingDayId === day.id;
              const isDropTarget =
                Boolean(draggingDayId) &&
                draggingDayId !== day.id &&
                dropTargetDayId === day.id;

              if (!canMoveDay) {
                return (
                  <button
                    key={day.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveTab(day.id)}
                    className="segmented-item shrink-0 tabular-nums"
                  >
                    <span style={{ backgroundColor: day.color }} className="chip-dot" />
                    <span>Day {day.day_index}</span>
                  </button>
                );
              }

              return (
                <div
                  key={day.id}
                  draggable={!reorderingDays}
                  data-selected={isSelected ? 'true' : undefined}
                  data-dragging={isDragging ? 'true' : undefined}
                  data-drop-target={isDropTarget ? 'true' : undefined}
                  title="点击切换日程，拖拽可左右互换行程"
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', day.id);
                    setDraggingDayId(day.id);
                    setDropTargetDayId(null);
                  }}
                  onDragOver={(e) => {
                    if (!draggingDayId || draggingDayId === day.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTargetDayId !== day.id) setDropTargetDayId(day.id);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropTargetDayId((prev) => (prev === day.id ? null : prev));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = draggingDayId;
                    setDraggingDayId(null);
                    setDropTargetDayId(null);
                    if (sourceId && sourceId !== day.id) {
                      void handleDropDayOnDay(sourceId, day.id);
                    }
                  }}
                  onDragEnd={() => {
                    setDraggingDayId(null);
                    setDropTargetDayId(null);
                  }}
                  className="segmented-item segmented-day-group shrink-0 tabular-nums"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveTab(day.id)}
                    className="segmented-tab-trigger"
                  >
                    <span style={{ backgroundColor: day.color }} className="chip-dot" />
                    <span>Day {day.day_index}</span>
                  </button>
                </div>
              );
            })}

            {isEditMode && (
              <button
                type="button"
                onClick={handleAddDay}
                className="segmented-item shrink-0 text-[var(--accent)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>加一天</span>
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 thin-scroll">
          {/* Wishlist View */}
          {activeTab === 'wishlist' && (
            <div className="space-y-3">
              <div className="card p-4">
                <p className="t-headline">想去备选池</p>
                <p className="mt-1 t-foot">
                  大家刷攻略看到的店先搜出来丢进这里，在右侧地图上看分布后，顺路再排进 Day 1 / Day 2。
                </p>
              </div>

              {wishlistStops.length === 0 ? (
                <div className="card-quiet p-8 text-center t-foot">
                  备选池目前是空的。在上方搜索地点或开启「地图选点」先攒几个想去的店吧。
                </div>
              ) : (
                wishlistStops.map((stop) => (
                  <StopCard
                    key={stop.id}
                    stop={stop}
                    photos={photosByStop.get(stop.id) || []}
                    days={payload.days}
                    isSelected={selectedStopId === stop.id}
                    isEditMode={isEditMode}
                    canMoveUp={false}
                    canMoveDown={false}
                    onSelect={() => setSelectedStopId(stop.id)}
                    onMoveUp={() => {}}
                    onMoveDown={() => {}}
                    onAssignDay={(dayId) => handleAssignDay(stop, dayId)}
                    onEdit={() => setEditingStop(stop)}
                    onDelete={() => handleDeleteStop(stop)}
                  />
                ))
              )}
            </div>
          )}

          {/* Specific Day View */}
          {activeDay && (
            <div className="space-y-3">
              {(() => {
                const dayStops = stopsByDay.get(activeDay.id) || [];
                const orderedIds = dayStops.map((s) => s.id);
                const dayIdx = payload.days.findIndex((d) => d.id === activeDay.id);

                return (
                  <>
                    <div className="card p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              style={{ backgroundColor: activeDay.color }}
                              className="chip-dot shrink-0"
                            />
                            <h2 className="t-headline min-w-0 truncate">
                              Day {activeDay.day_index} · {activeDay.title}
                            </h2>
                          </div>
                          {activeDay.summary && (
                            <p className="mt-1 t-foot">{activeDay.summary}</p>
                          )}
                        </div>
                        {isEditMode && (
                          <div className="flex shrink-0 items-center gap-1">
                            {dayIdx > 0 && (
                              <button
                                type="button"
                                disabled={reorderingDays}
                                onClick={() => void handleMoveDayOrder(activeDay.id, -1)}
                                className="btn btn-icon btn-sm text-[var(--ink-2)]"
                                title="与前一天整体对调"
                                aria-label={`把 Day ${activeDay.day_index} 整体上移`}
                              >
                                <ArrowUp className="h-4 w-4" />
                              </button>
                            )}
                            {dayIdx < payload.days.length - 1 && (
                              <button
                                type="button"
                                disabled={reorderingDays}
                                onClick={() => void handleMoveDayOrder(activeDay.id, 1)}
                                className="btn btn-icon btn-sm text-[var(--ink-2)]"
                                title="与后一天整体对调"
                                aria-label={`把 Day ${activeDay.day_index} 整体下移`}
                              >
                                <ArrowDown className="h-4 w-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingDay(activeDay)}
                              className="btn btn-icon btn-sm text-[var(--ink-2)]"
                              title="编辑当天简介"
                              aria-label="编辑当天简介"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            {payload.days.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteDay(activeDay.id)}
                                className="btn btn-danger btn-icon btn-sm"
                                title="移除此天（站点退回备选池）"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                    </div>

                    {dayStops.length === 0 ? (
                      <div className="card-quiet p-8 text-center t-foot">
                        这一天还没有安排站点。你可以直接搜索添加，或从「备选池」挑顺路的点加入。
                      </div>
                    ) : (
                      <div>
                        {dayStops.map((stop, idx) => {
                          const prevStop = idx > 0 ? dayStops[idx - 1] : null;
                          const seg = prevStop
                            ? segmentsByPair.get(`${prevStop.id}::${stop.id}`)
                            : undefined;

                          return (
                            <React.Fragment key={stop.id}>
                              {seg && (
                                <SegmentConnector
                                  segment={seg}
                                  isEditMode={isEditMode}
                                  hasAmapReady={Boolean(amapInstance)}
                                  isComputing={computingSegId === seg.id}
                                  onChangeMode={(mode) => handleChangeSegmentMode(seg, mode)}
                                  onComputeRealRoute={() => handleComputeAmapSegment(seg)}
                                />
                              )}
                              <StopCard
                                stop={stop}
                                photos={photosByStop.get(stop.id) || []}
                                orderIndex={idx + 1}
                                dayColor={activeDay.color}
                                days={payload.days}
                                prevStop={prevStop}
                                inboundMode={seg?.travel_mode}
                                isSelected={selectedStopId === stop.id}
                                isEditMode={isEditMode}
                                canMoveUp={idx > 0}
                                canMoveDown={idx < dayStops.length - 1}
                                onSelect={() => setSelectedStopId(stop.id)}
                                onMoveUp={() =>
                                  handleMoveStopOrder(activeDay.id, orderedIds, idx, -1)
                                }
                                onMoveDown={() =>
                                  handleMoveStopOrder(activeDay.id, orderedIds, idx, 1)
                                }
                                onAssignDay={(dayId) => handleAssignDay(stop, dayId)}
                                onEdit={() => setEditingStop(stop)}
                                onDelete={() => handleDeleteStop(stop)}
                              />
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {/* All Days Overview */}
          {activeTab === 'all' && (
            <div className="space-y-4">
              {payload.days.map((day) => {
                const dayStops = stopsByDay.get(day.id) || [];
                const stats = payload.dayStats[day.id];
                return (
                  <div key={day.id} className="card p-4">
                    <button
                      type="button"
                      onClick={() => setActiveTab(day.id)}
                      className="flex w-full items-center justify-between text-left"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          style={{ backgroundColor: day.color }}
                          className="chip-dot"
                        />
                        <div>
                          <p className="t-headline">
                            Day {day.day_index} · {day.title}
                          </p>
                          <p className="t-foot tabular-nums">
                            {dayStops.length} 站 · 交通{' '}
                            {stats?.travelSeconds
                              ? formatDurationSeconds(stats.travelSeconds)
                              : '0 分钟'}{' '}
                            · {formatDistance(stats?.distanceMeters || 0)}
                          </p>
                        </div>
                      </div>
                      <span className="chip chip-accent">展开</span>
                    </button>

                    {dayStops.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 hairline-t pt-3">
                        {dayStops.map((s, idx) => (
                          <button
                            key={s.id}
                            type="button"
                            data-stop-id={s.id}
                            onClick={() => setSelectedStopId(s.id)}
                            className={`chip h-7 transition-colors ${
                              selectedStopId === s.id
                                ? 'chip-accent'
                                : 'hover:bg-[var(--fill-strong)]'
                            }`}
                          >
                            <span
                              style={{ backgroundColor: day.color }}
                              className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold text-white tabular-nums"
                            >
                              {idx + 1}
                            </span>
                            <span>{s.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setActiveTab('wishlist')}
                className="card flex w-full items-center justify-between p-4 text-left transition-colors hover:bg-[var(--fill)]"
              >
                <div className="flex items-center gap-2">
                  <Star className="h-4 w-4 fill-current text-[var(--ink-2)]" />
                  <span className="t-body font-semibold">
                    想去备选池（{wishlistStops.length} 个未排日程）
                  </span>
                </div>
                <span className="t-foot text-[var(--accent)]">去挑选排线</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  if (!currentSlug) {
    return (
      <div className="h-full w-full overflow-y-auto scroll-smooth bg-[var(--bg)]">
        <HomePage
          trips={tripsList}
          loading={loading}
          onOpenTrip={(slug) => navigateToTrip(slug)}
          onCreateTrip={() => setShowNewTrip(true)}
        />

        {pageError && (
          <div className="toast-island fixed bottom-6 left-1/2 z-60 -translate-x-1/2">
            {pageError}
          </div>
        )}

        {showNewTrip && (
          <NewTripModal
            cityCenters={serverConfig?.cityCenters || { 杭州: { lng: 120.1489, lat: 30.246 } }}
            onClose={() => setShowNewTrip(false)}
            onCreate={handleCreateTrip}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg)]">
      {/* Top Bar */}
      <header className="nav-blur z-40 flex shrink-0 flex-wrap items-center gap-2 px-3 py-2 sm:h-14 sm:flex-nowrap sm:px-5 sm:py-0">
        <div className="order-2 flex w-full min-w-0 items-center gap-2 sm:order-none sm:w-auto sm:flex-1 sm:gap-3">
          <button
            type="button"
            onClick={navigateHome}
            className="flex shrink-0 items-center gap-2"
            title="返回路书首页"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--ink)] text-white">
              <Compass className="h-4.5 w-4.5" />
            </div>
            <span className="hidden md:inline text-sm font-semibold tracking-tight">
              路书地图
            </span>
          </button>

          <div className="hidden h-4 w-px bg-[var(--hairline)] md:block" />

          {/* 回首页选择其它城市路书 */}
          <button
            type="button"
            onClick={navigateHome}
            className="btn btn-plain shrink-0"
            title="选择其它城市路书"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">全部路书</span>
          </button>

          <span className="t-body min-w-0 flex-1 truncate font-semibold">
            {payload?.trip.title || ''}
          </span>

          <button
            type="button"
            onClick={() => setShowNewTrip(true)}
            className="btn btn-secondary shrink-0"
            title="新建一条旅行路书"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">新建路书</span>
          </button>
        </div>

        <div className="order-1 ml-auto flex shrink-0 items-center gap-1.5 sm:order-none sm:ml-0 sm:gap-2">
          {/* Edit Mode / Read-only Pill */}
          {isEditMode ? (
            <button
              type="button"
              onClick={handleLockReadOnly}
              className="btn btn-secondary"
              title="点击锁定为只读视角"
            >
              <LockOpen className="h-4 w-4 text-[var(--success)]" />
              <span className="hidden sm:inline">协作编辑中</span>
              <span className="sm:hidden">编辑中</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowUnlock(true)}
              className="btn btn-plain"
            >
              <Lock className="h-4 w-4" />
              <span className="hidden sm:inline">只读模式 · 暗号编辑</span>
              <span className="sm:hidden">输入暗号</span>
            </button>
          )}

          {/* Undo（只撤销上一步删除；之后有任何新修改，快照即被丢弃） */}
          {isEditMode && (
            <button
              type="button"
              onClick={() => handleUndo()}
              disabled={!payload || payload.undo.count === 0 || undoing}
              title={payload?.undo.label ? `撤销：${payload.undo.label}` : '没有可撤销的操作'}
              className="btn btn-secondary"
            >
              <Undo2 className="h-4 w-4" />
              <span className="hidden sm:inline">撤销</span>
            </button>
          )}

          {/* Share & Fork */}
          <button
            type="button"
            onClick={() => setShowShare(true)}
            disabled={!payload}
            className="btn btn-primary"
          >
            <Share2 className="h-4 w-4" />
            <span className="hidden sm:inline">分享 / 复制</span>
          </button>

          {/* AMap Config */}
          <button
            type="button"
            onClick={() => setShowAmapSettings(true)}
            className="btn btn-secondary"
            title="配置高德地图 Key 或切换离线矢量画布"
          >
            <KeyRound
              className={`h-4 w-4 ${amapCreds.canLoadAmap ? 'text-[var(--success)]' : ''}`}
            />
            <span className="hidden lg:inline">
              {amapCreds.canLoadAmap ? '高德已配' : '高德Key'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center t-foot">
          正在从 SQLite 载入路书与路线缓存...
        </div>
      ) : pageError || !payload ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="t-body text-[var(--danger)]">{pageError || '无法加载行程'}</p>
          <button
            type="button"
            onClick={navigateHome}
            className="btn btn-primary"
          >
            返回路书首页
          </button>
        </div>
      ) : (
        <main className="relative flex flex-1 overflow-hidden">
          {/* Desktop Left Rail */}
          <aside className="hidden md:flex md:w-[410px] lg:w-[450px] shrink-0 flex-col hairline-r bg-[var(--bg)] overflow-hidden">
            {renderItineraryPanelContent()}
          </aside>

          {/* Map Viewport (Right on Desktop, Fullscreen behind drawer on Mobile) */}
          <section className="relative flex-1 overflow-hidden">
            <MapCanvas
              trip={payload.trip}
              days={payload.days}
              stops={payload.stops}
              segments={payload.segments}
              activeTab={activeTab}
              selectedStopId={selectedStopId}
              pickPinMode={pickPinMode}
              previewPoi={previewPoi}
              centerOffsetY={mapCenterOffsetY}
              isEditMode={isEditMode}
              serverConfig={serverConfig}
              clientSettings={clientSettings}
              onSelectStop={(id) => setSelectedStopId(id)}
              onClearPreview={() => setPreviewPoi(null)}
              onPickCoordinates={handlePickCoordinates}
              onOpenStopDetail={(stop) => setEditingStop(stop)}
              onOpenAmapSettings={() => setShowAmapSettings(true)}
              onAmapInstanceChange={setAmapInstance}
            />
          </section>

          {/* Mobile Bottom Sheet Drawer */}
          <div
            className={`sheet md:hidden fixed inset-x-0 bottom-0 z-35 flex flex-col transition-[height] duration-200 ease-out ${
              sheetState === 'peek'
                ? 'h-[118px]'
                : sheetState === 'half'
                  ? 'h-[38vh]'
                  : 'h-[85vh]'
            }`}
          >
            <button
              type="button"
              onClick={() =>
                setSheetState((prev) =>
                  prev === 'peek' ? 'half' : prev === 'half' ? 'full' : 'peek'
                )
              }
              className="flex shrink-0 items-center justify-between px-4 py-2.5"
            >
              <span className="t-cap">
                {sheetState === 'peek'
                  ? '上滑/点击展开行程列表'
                  : sheetState === 'half'
                    ? '点击放大或收起看全屏地图'
                    : '点击收起看地图'}
              </span>
              <div className="h-1 w-10 rounded-full bg-[var(--fill-strong)]" />
              <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[var(--accent)]">
                {sheetState === 'full' ? (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" /> 收起
                  </>
                ) : (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" /> 切换高度
                  </>
                )}
              </span>
            </button>
            <div className="flex-1 overflow-hidden">
              {renderItineraryPanelContent(sheetState !== 'full')}
            </div>
          </div>
        </main>
      )}

      {/* Toast */}
      {toast && (
        <div className="toast-island pointer-events-auto fixed bottom-6 left-1/2 z-60 -translate-x-1/2">
          <span>{toast.msg}</span>
          {toast.undo && isEditMode && (
            <button
              type="button"
              onClick={() => handleUndo()}
              disabled={undoing}
              className="btn"
            >
              <Undo2 className="h-3.5 w-3.5" />
              撤销
            </button>
          )}
        </div>
      )}

      {/* Modals */}
      {showUnlock && payload && (
        <UnlockModal
          tripSlug={payload.trip.slug}
          onClose={() => setShowUnlock(false)}
          onUnlock={handleUnlock}
        />
      )}

      {showShare && payload && (
        <ShareForkModal
          trip={payload.trip}
          onClose={() => setShowShare(false)}
          onFork={handleForkTrip}
        />
      )}

      {showNewTrip && (
        <NewTripModal
          cityCenters={serverConfig?.cityCenters || { 杭州: { lng: 120.1489, lat: 30.246 } }}
          onClose={() => setShowNewTrip(false)}
          onCreate={handleCreateTrip}
        />
      )}
      {showTripEditor && payload && (
        <TripEditorModal
          trip={payload.trip}
          days={payload.days}
          onClose={() => setShowTripEditor(false)}
          onSave={handleSaveTripInfo}
        />
      )}

      {editingDay && payload && (
        <DayEditorModal
          day={editingDay}
          onClose={() => setEditingDay(null)}
          onSave={(form) => handleSaveDayInfo(editingDay.id, form)}
        />
      )}

      {(editingStop || draftPin) && payload && (
        <StopEditorModal
          stop={editingStop}
          draftPin={draftPin}
          days={payload.days}
          photos={editingStop ? photosByStop.get(editingStop.id) || [] : []}
          isEditMode={isEditMode}
          onUploadPhotos={handleUploadStopPhotos}
          onDeletePhoto={handleDeleteStopPhoto}
          onSetCoverPhoto={handleSetStopCoverPhoto}
          onDeleteStop={async (stop) => {
            await handleDeleteStop(stop);
            setEditingStop(null);
            setDraftPin(null);
          }}
          onClose={() => {
            setEditingStop(null);
            setDraftPin(null);
          }}
          onSaveStop={handleSaveStopModal}
        />
      )}

      {showAmapSettings && (
        <AmapSettingsModal
          serverConfig={serverConfig}
          settings={clientSettings}
          onSave={(next) => {
            setClientSettings(next);
            saveAmapClientSettings(next);
            notify(
              next.key && next.preferAmap
                ? '已保存高德配置，正在尝试切换实景底图'
                : '已切换为内置离线矢量画布模式'
            );
          }}
          onClose={() => setShowAmapSettings(false)}
        />
      )}
    </div>
  );
}

export default App;
