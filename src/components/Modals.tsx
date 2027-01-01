import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  GitFork,
  KeyRound,
  Lock,
  MapPin,
  Navigation,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AmapClientSettings,
  AmapMapStyle,
  AppConfig,
  StopCategory,
  StopPhoto,
  Trip,
  TripDay,
  TripStop,
} from '../types';
import { AMAP_MAP_STYLES } from '../lib/amap';
import { CATEGORY_META, buildAmapNavigationUrl } from '../lib/format';
import { StopPhotoGallery } from './StopPhotoGallery';

interface ModalShellProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

const ModalShell: React.FC<ModalShellProps> = ({ title, subtitle, onClose, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center scrim p-0 sm:p-4"
      // 只在遮罩上按下时关闭：用 mousedown 而非 click，否则在表单里按下拖选、
      // 松开时鼠标滑出面板，浏览器会在遮罩上合成 click 导致弹窗误关
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto modal-panel rounded-b-none sm:rounded-[var(--radius-xl)] p-5 thin-scroll">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="t-headline">{title}</h2>
            {subtitle && <p className="mt-0.5 t-foot">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-icon btn-sm text-[var(--ink-2)]"
            aria-label="关闭弹窗"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
};

// 1. Unlock Edit Mode Modal
export const UnlockModal: React.FC<{
  tripSlug: string;
  onClose: () => void;
  onUnlock: (passcode: string) => Promise<void>;
}> = ({ tripSlug, onClose, onUnlock }) => {
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const demoHint =
    tripSlug === 'hangzhou-weekend'
      ? '6688'
      : tripSlug === 'chengdu-chill'
        ? '8888'
        : '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await onUnlock(passcode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '暗号验证失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell
      title="输入编辑暗号"
      subtitle="默认分享链接为只读视角，输入与朋友约定的暗号即可一起修改行程"
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="field-label block">编辑暗号</label>
          <div className="relative mt-1.5">
            <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" />
            <input
              autoFocus
              type="text"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={demoHint ? `示例行程暗号：${demoHint}` : '请输入编辑暗号'}
              className="field pl-9"
            />
          </div>
          {demoHint && (
            <p className="mt-1.5 t-foot">
              当前内置演示行程的编辑暗号为：<strong className="tabular-nums">{demoHint}</strong>{' '}
              <button
                type="button"
                onClick={() => setPasscode(demoHint)}
                className="btn btn-plain btn-sm ml-1"
              >
                一键填入
              </button>
            </p>
          )}
          {error && <p className="mt-1.5 t-foot text-[var(--danger)]">{error}</p>}
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            继续只读浏览
          </button>
          <button
            type="submit"
            disabled={loading || !passcode.trim()}
            className="btn btn-primary"
          >
            {loading ? '验证中...' : '解锁编辑模式'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

// 2. Share & Fork Modal
export const ShareForkModal: React.FC<{
  trip: Trip;
  onClose: () => void;
  onFork: (title: string, passcode: string) => Promise<void>;
}> = ({ trip, onClose, onFork }) => {
  const shareUrl = `${window.location.origin}/trip/${trip.slug}`;
  const [copied, setCopied] = useState(false);
  const [forkTitle, setForkTitle] = useState(`${trip.title}（我的副本）`);
  const [forkPasscode, setForkPasscode] = useState('6688');
  const [forking, setForking] = useState(false);
  const [error, setError] = useState('');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleFork = async (e: React.FormEvent) => {
    e.preventDefault();
    setForking(true);
    setError('');
    try {
      await onFork(forkTitle, forkPasscode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '克隆失败');
    } finally {
      setForking(false);
    }
  };

  return (
    <ModalShell
      title="分享与复制行程"
      subtitle="链接打开默认只读，朋友点开直接看地图和路线；若要一起改，告诉他们编辑暗号即可"
      onClose={onClose}
    >
      <div className="space-y-5">
        <div className="card-quiet p-3.5">
          <label className="field-label block">只读分享链接</label>
          <div className="mt-2 flex items-center gap-2">
            <input readOnly value={shareUrl} className="field flex-1" />
            <button
              type="button"
              onClick={handleCopy}
              className="btn btn-primary shrink-0"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? '已复制' : '复制链接'}</span>
            </button>
          </div>
          <p className="mt-2 t-foot">
            已缓存的高德路线坐标会随链接一起保存在 SQLite 中，朋友点开查看零算路 API 消耗。
          </p>
        </div>

        <form onSubmit={handleFork} className="space-y-3 hairline-t pt-4">
          <div className="flex items-center gap-1.5 t-body">
            <GitFork className="h-4 w-4 text-[var(--accent)]" />
            <span>复制成我的新行程（Fork）</span>
          </div>
          <p className="t-foot">
            保留全部景点、备选池、防踩坑备注与缓存路径，生成一条带新链接的新路书供你自由修改。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="field-label block">新行程名称</label>
              <input
                type="text"
                value={forkTitle}
                onChange={(e) => setForkTitle(e.target.value)}
                className="field mt-1"
              />
            </div>
            <div>
              <label className="field-label block">新编辑暗号</label>
              <input
                type="text"
                value={forkPasscode}
                onChange={(e) => setForkPasscode(e.target.value)}
                className="field mt-1"
              />
            </div>
          </div>
          {error && <p className="t-foot text-[var(--danger)]">{error}</p>}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={forking || !forkTitle.trim()}
              className="btn btn-secondary"
            >
              <GitFork className="h-3.5 w-3.5" />
              <span>{forking ? '复制中...' : '一键复制为新行程'}</span>
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
};

// 3. New Trip Modal
export const NewTripModal: React.FC<{
  cityCenters: Record<string, { lng: number; lat: number }>;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    city: string;
    description: string;
    daysCount: number;
    passcode: string;
  }) => Promise<void>;
}> = ({ cityCenters, onClose, onCreate }) => {
  const cities = Object.keys(cityCenters);
  const [title, setTitle] = useState('');
  const [city, setCity] = useState(cities[0] || '杭州');
  const [daysCount, setDaysCount] = useState(2);
  const [passcode, setPasscode] = useState('6688');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await onCreate({ title, city, description, daysCount, passcode });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell
      title="新建同行路书"
      subtitle="保存到本地 SQLite 数据库，生成后即可分享链接或拉朋友一起填景点"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="field-label block">行程名称</label>
          <input
            autoFocus
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：五一南京吃喝逛 3 日游"
            className="field mt-1"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="field-label block">目的地城市</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="field mt-1"
            >
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label block">编辑暗号</label>
            <input
              type="text"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="如 6688"
              className="field mt-1"
            />
          </div>
        </div>

        <div>
          <label className="field-label block">游玩天数</label>
          <div className="segmented mt-1.5 flex-wrap">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <button
                key={d}
                type="button"
                aria-selected={daysCount === d}
                onClick={() => setDaysCount(d)}
                className="segmented-item"
              >
                {d} 天
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="field-label block">行程简介（可选）</label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="例如：不早起、以美食和拍照机位为主，顺路才去"
            className="field mt-1"
          />
        </div>

        {error && <p className="t-foot text-[var(--danger)]">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            取消
          </button>
          <button
            type="submit"
            disabled={loading || !title.trim()}
            className="btn btn-primary"
          >
            {loading ? '创建中...' : '创建并开始排路线'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

// 3.5 路书标题 / 简介编辑
export const TripEditorModal: React.FC<{
  trip: Trip;
  days: TripDay[];
  onClose: () => void;
  onSave: (form: {
    title: string;
    description: string;
    orderedDayIds?: string[];
  }) => Promise<void>;
}> = ({ trip, days, onClose, onSave }) => {
  const [title, setTitle] = useState(trip.title);
  const [description, setDescription] = useState(trip.description);
  const [orderedDays, setOrderedDays] = useState<TripDay[]>(days);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const moveDayTo = (from: number, to: number) => {
    if (from === to || to < 0 || to >= orderedDays.length) return;
    const copy = [...orderedDays];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    setOrderedDays(copy);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const orderChanged = orderedDays.some((day, idx) => day.id !== days[idx]?.id);
      await onSave({
        title: title.trim(),
        description: description.trim(),
        orderedDayIds: orderChanged ? orderedDays.map((day) => day.id) : undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell
      title="编辑路书信息"
      subtitle="标题和简介会同步给所有打开这条路书的人"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="field-label block">路书标题</label>
          <input
            autoFocus
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：成都周末松弛路线"
            className="field mt-1"
          />
        </div>

        <div>
          <label className="field-label block">路书简介（可选）</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="一句话说清这条路线的气质，例如：不早起、以美食和拍照机位为主"
            className="field mt-1"
          />
        </div>
        {orderedDays.length > 1 && (
          <div>
            <label className="field-label block">日程顺序</label>
            <div className="mt-1 space-y-1.5">
              {orderedDays.map((day, idx) => {
                const dayDisplay =
                  /^\s*第\s*\d+\s*天路线\s*$/.test(day.title) && day.summary
                    ? `Day ${day.day_index} · ${day.summary}`
                    : `Day ${day.day_index} · ${day.title}`;
                return (
                  <div key={day.id} className="card-quiet flex items-center gap-2 px-3 py-2">
                    <span style={{ backgroundColor: day.color }} className="chip-dot shrink-0" />
                    <span className="t-body min-w-0 flex-1 truncate">{dayDisplay}</span>
                    <select
                      value={idx}
                      onChange={(e) => moveDayTo(idx, Number(e.target.value))}
                      className="field w-28 shrink-0"
                      aria-label={`「${dayDisplay}」排在第几天`}
                    >
                      {orderedDays.map((_, pos) => (
                        <option key={pos} value={pos}>
                          Day {pos + 1}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
            <p className="mt-1.5 t-foot">
              用下拉框把某一天放到第几天，保存后生效；站点与已算路线跟着整天走。
            </p>
          </div>
        )}

        {error && <p className="t-foot text-[var(--danger)]">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            取消
          </button>
          <button
            type="submit"
            disabled={loading || !title.trim()}
            className="btn btn-primary"
          >
            {loading ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

// 3.6 单日简介编辑（主题固定为第 N 天路线）
export const DayEditorModal: React.FC<{
  day: TripDay;
  onClose: () => void;
  onSave: (form: { title: string; summary: string }) => Promise<void>;
}> = ({ day, onClose, onSave }) => {
  const fixedTitle = `第 ${day.day_index} 天路线`;
  const [summary, setSummary] = useState(day.summary);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await onSave({ title: fixedTitle, summary: summary.trim() });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell
      title={`编辑 Day ${day.day_index}`}
      subtitle={`当天主题：${fixedTitle}`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="field-label block">当天简介（可选）</label>
          <textarea
            autoFocus
            rows={3}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="例如：上午早起冲熊猫，中午回市区吃面休息，傍晚去东郊拍照"
            className="field mt-1"
          />
        </div>

        {error && <p className="t-foot text-[var(--danger)]">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            取消
          </button>
          <button
            type="submit"
            disabled={loading}
            className="btn btn-primary"
          >
            {loading ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

// 4. Stop Detail / Create Custom Pin Modal
export interface DraftPin {
  lng: number;
  lat: number;
  address?: string;
  defaultDayId: string | null;
}

export const StopEditorModal: React.FC<{
  stop: TripStop | null;
  draftPin: DraftPin | null;
  days: TripDay[];
  photos: StopPhoto[];
  isEditMode: boolean;
  onClose: () => void;
  onUploadPhotos: (stopId: string, files: File[]) => Promise<void>;
  onDeletePhoto: (stopId: string, photoId: string) => Promise<void>;
  onSetCoverPhoto: (stopId: string, photoId: string) => Promise<void>;
  onDeleteStop: (stop: TripStop) => Promise<void>;
  onSaveStop: (payload: {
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
  }) => Promise<void>;
}> = ({
  stop,
  draftPin,
  days,
  photos,
  isEditMode,
  onClose,
  onSaveStop,
  onUploadPhotos,
  onDeletePhoto,
  onSetCoverPhoto,
  onDeleteStop,
}) => {
  const isNew = !stop && Boolean(draftPin);
  const readOnly = !isEditMode && !isNew;
  const stopId = stop?.id ?? null;

  const [name, setName] = useState(stop?.name || '');
  const [address, setAddress] = useState(stop?.address || draftPin?.address || '');
  const [dayId, setDayId] = useState<string>(
    stop ? stop.day_id || '' : draftPin?.defaultDayId || ''
  );
  const [category, setCategory] = useState<StopCategory>(stop?.category || 'scenic');
  const [stayMinutes, setStayMinutes] = useState(stop?.stay_minutes ?? 0);
  const [costEstimate, setCostEstimate] = useState(stop?.cost_estimate ?? 0);
  const [closedInfo, setClosedInfo] = useState(stop?.closed_info || '');
  const [reservationNote, setReservationNote] = useState(stop?.reservation_note || '');
  const [notes, setNotes] = useState(stop?.notes || '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');

  // 第一次点击只进入确认态，避免误删；删除本身可撤销（payload.undo）
  const handleDelete = async () => {
    if (!stop) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setError('');
    try {
      await onDeleteStop(stop);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
      setDeleting(false);
    }
  };

  const lng = stop ? stop.lng : draftPin?.lng || 0;
  const lat = stop ? stop.lat : draftPin?.lat || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      onClose();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSaveStop({
        id: stop?.id,
        day_id: dayId || null,
        name,
        address,
        lng,
        lat,
        category,
        stay_minutes: stayMinutes,
        closed_info: closedInfo,
        reservation_note: reservationNote,
        notes,
        cost_estimate: costEstimate,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={isNew ? '在地图位置添加新地点' : readOnly ? stop?.name || '地点详情' : '编辑地点与防踩坑备注'}
      subtitle={`GCJ-02 坐标：${lng.toFixed(5)}, ${lat.toFixed(5)}`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="field-label block">地点名称</label>
            <input
              autoFocus={isNew}
              disabled={readOnly}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：茅家埠拍照机位 / 宝藏面馆"
              className="field mt-1"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="field-label block">地址 / 位置说明</label>
            <input
              disabled={readOnly}
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="可选，如：西湖区龙井支路附近"
              className="field mt-1"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="field-label block">归属日程</label>
            <select
              disabled={readOnly}
              value={dayId}
              onChange={(e) => setDayId(e.target.value)}
              className="field mt-1"
            >
              <option value="">想去备选池</option>
              {days.map((d) => (
                <option key={d.id} value={d.id}>
                  Day {d.day_index} · {d.title}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="field-label block">分类标签</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {(Object.keys(CATEGORY_META) as StopCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  disabled={readOnly}
                  aria-selected={category === cat}
                  onClick={() => setCategory(cat)}
                  className={
                    category === cat
                      ? 'chip chip-accent cursor-pointer disabled:cursor-default'
                      : 'chip cursor-pointer disabled:cursor-default'
                  }
                >
                  <span
                    className="chip-dot"
                    style={{ backgroundColor: CATEGORY_META[cat].dot }}
                  />
                  {CATEGORY_META[cat].label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="field-label block">预计停留（分钟）</label>
            <input
              disabled={readOnly}
              type="number"
              min={0}
              step={15}
              value={stayMinutes}
              onChange={(e) => setStayMinutes(Number(e.target.value))}
              className="field mt-1 tabular-nums"
            />
          </div>

          <div>
            <label className="field-label block">人均预算（元）</label>
            <input
              disabled={readOnly}
              type="number"
              min={0}
              step={10}
              value={costEstimate}
              onChange={(e) => setCostEstimate(Number(e.target.value))}
              className="field mt-1 tabular-nums"
            />
          </div>
        </div>

        <div className="card-quiet p-3 space-y-2.5">
          <p className="field-label">防踩坑信息字段</p>
          <div>
            <label className="field-label block">闭馆日 / 营业时间</label>
            <input
              disabled={readOnly}
              type="text"
              value={closedInfo}
              onChange={(e) => setClosedInfo(e.target.value)}
              placeholder="例如：周一闭馆，17:00 停止入场"
              className="field mt-1"
            />
          </div>
          <div>
            <label className="field-label block">预约 / 排队提醒</label>
            <input
              disabled={readOnly}
              type="text"
              value={reservationNote}
              onChange={(e) => setReservationNote(e.target.value)}
              placeholder="例如：提前 3 天在小程序约上午场"
              className="field mt-1"
            />
          </div>
        </div>

        <div>
          <label className="field-label block">推荐菜 / 拍照机位 / 同行备注</label>
          <textarea
            disabled={readOnly}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="记下攻略亮点、避坑提示或集合地点..."
            className="field mt-1"
          />
        </div>

        <StopPhotoGallery
          stopId={stopId}
          photos={photos}
          canEdit={!readOnly}
          onUpload={(files) => (stopId ? onUploadPhotos(stopId, files) : Promise.resolve())}
          onDelete={(photoId) =>
            stopId ? onDeletePhoto(stopId, photoId) : Promise.resolve()
          }
          onSetCover={(photoId) =>
            stopId ? onSetCoverPhoto(stopId, photoId) : Promise.resolve()
          }
        />

        {error && <p className="t-foot text-[var(--danger)]">{error}</p>}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {stop ? (
              <a
                href={buildAmapNavigationUrl(stop)}
                target="_blank"
                rel="noreferrer"
                className="btn btn-plain btn-sm"
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>去高德导航</span>
              </a>
            ) : (
              <span className="t-foot inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                已拾取坐标
              </span>
            )}

            {stop && !readOnly && (
              <button
                type="button"
                onClick={handleDelete}
                onBlur={() => setConfirmDelete(false)}
                disabled={deleting || saving}
                className="btn btn-danger btn-sm"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {deleting ? '删除中...' : confirmDelete ? '再点一次确认删除' : '删除地点'}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              {readOnly ? '关闭' : '取消'}
            </button>
            {!readOnly && (
              <button
                type="submit"
                disabled={saving || !name.trim()}
                className="btn btn-primary"
              >
                {saving ? '保存中...' : isNew ? '添加到路书' : '保存修改'}
              </button>
            )}
          </div>
        </div>
      </form>
    </ModalShell>
  );
};

// 5. AMap Key Settings Modal
export const AmapSettingsModal: React.FC<{
  serverConfig: AppConfig | null;
  settings: AmapClientSettings;
  onSave: (next: AmapClientSettings) => void;
  onClose: () => void;
}> = ({ serverConfig, settings, onSave, onClose }) => {
  const [key, setKey] = useState(settings.key);
  const [jscode, setJscode] = useState(settings.jscode);
  const [preferAmap, setPreferAmap] = useState(settings.preferAmap);
  const [mapStyle, setMapStyle] = useState<AmapMapStyle>(settings.mapStyle);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ key: key.trim(), jscode: jscode.trim(), preferAmap, mapStyle });
    onClose();
  };

  return (
    <ModalShell
      title="高德地图接入配置"
      subtitle="个人非商业使用免费（JS 初始化 150万次/月、算路 15万次/月、搜索 5,000次/月）"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="card-quiet p-3 t-foot space-y-1">
          <p className="field-label">当前服务端 .env 状态：</p>
          <p className="flex flex-wrap items-center gap-1.5">
            <span>• Web JS Key：</span>
            <span className={serverConfig?.amapKey ? 'chip chip-success' : 'chip'}>
              {serverConfig?.amapKey ? '已配置' : '未配置'}
            </span>
            {!serverConfig?.amapKey && <span>（默认使用内置离线矢量路书画布）</span>}
          </p>
          <p className="flex flex-wrap items-center gap-1.5">
            <span>• _AMapService 安全密钥代理：</span>
            <span
              className={serverConfig?.hasServerJsCodeProxy ? 'chip chip-success' : 'chip'}
            >
              {serverConfig?.hasServerJsCodeProxy ? '已启用' : '未启用'}
            </span>
            {serverConfig?.hasServerJsCodeProxy && <span>（密钥保存在服务端）</span>}
          </p>
        </div>

        <label className="card-quiet flex items-center justify-between gap-3 p-3 cursor-pointer">
          <div>
            <p className="t-body">启用高德实景底图（配置 Key 后生效）</p>
            <p className="t-foot">
              关闭或未填 Key 时，自动使用内置离线矢量画布，不影响打点、排序与分享
            </p>
          </div>
          <input
            type="checkbox"
            checked={preferAmap}
            onChange={(e) => setPreferAmap(e.target.checked)}
            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
        </label>

        <div className="space-y-2">
          <p className="field-label">底图样式（地铁线路只在部分样式里显示）</p>
          {AMAP_MAP_STYLES.map((style) => (
            <label
              key={style.id}
              className="card-quiet flex cursor-pointer items-center justify-between gap-3 p-3"
            >
              <div>
                <p className="t-body">{style.label}</p>
                <p className="t-foot">{style.hint}</p>
              </div>
              <input
                type="radio"
                name="amap-map-style"
                value={style.id}
                checked={mapStyle === style.id}
                onChange={() => setMapStyle(style.id)}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
            </label>
          ))}
        </div>

        <div className="space-y-2.5">
          <div>
            <label className="field-label block">
              浏览器临时高德 Web 端 Key（可选，仅存本地浏览器）
            </label>
            <div className="relative mt-1">
              <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                type="text"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="在高德控制台申请的 Web端 (JS API) Key"
                className="field pl-9"
              />
            </div>
          </div>

          <div>
            <label className="field-label block">
              对应安全密钥 securityJsCode（生产建议改放服务端 .env）
            </label>
            <input
              type="text"
              value={jscode}
              onChange={(e) => setJscode(e.target.value)}
              placeholder="与上方 Key 配对的 jscode"
              className="field mt-1"
            />
          </div>
        </div>

        <p className="t-foot">
          提示：若部署到公网给朋友长期用，建议把 Key 与安全密钥写进项目根目录的{' '}
          <code className="rounded-[var(--radius-s)] bg-[var(--fill)] px-1 py-0.5">.env</code>
          （本服务端已内置{' '}
          <code className="rounded-[var(--radius-s)] bg-[var(--fill)] px-1 py-0.5">
            /_AMapService
          </code>{' '}
          代理路由）。
        </p>

        <div className="flex justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setKey('');
              setJscode('');
              onSave({ key: '', jscode: '', preferAmap: false, mapStyle });
              onClose();
            }}
            className="btn btn-danger"
          >
            切回离线画布
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              取消
            </button>
            <button type="submit" className="btn btn-primary">
              保存并应用
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
};
