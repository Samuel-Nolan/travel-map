import React from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bike,
  Bus,
  Car,
  Clock,
  Footprints,
  Navigation,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import type { RouteSegment, StopPhoto, TravelMode, TripDay, TripStop } from '../types';
import {
  CATEGORY_META,
  TRAVEL_MODE_META,
  buildAmapNavigationUrl,
  formatDistance,
  formatDurationSeconds,
  formatMinutes,
  hasPitfallWarning,
} from '../lib/format';

interface StopCardProps {
  stop: TripStop;
  photos: StopPhoto[];
  orderIndex?: number;
  dayColor?: string;
  days: TripDay[];
  prevStop?: TripStop | null;
  inboundMode?: TravelMode;
  isSelected: boolean;
  isEditMode: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSelect: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onAssignDay: (dayId: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
}

export const StopCard: React.FC<StopCardProps> = ({
  stop,
  photos,
  orderIndex,
  dayColor,
  days,
  prevStop,
  inboundMode,
  isSelected,
  isEditMode,
  canMoveUp,
  canMoveDown,
  onSelect,
  onMoveUp,
  onMoveDown,
  onAssignDay,
  onEdit,
  onDelete,
}) => {
  const cat = CATEGORY_META[stop.category] || CATEGORY_META.scenic;
  const warning = hasPitfallWarning(stop);

  return (
    <div
      data-stop-id={stop.id}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group relative card p-3.5 cursor-pointer transition-shadow ${
        isSelected ? 'card-selected' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        {/* Sequence / Wishlist Marker */}
        {orderIndex !== undefined ? (
          <div
            style={{ backgroundColor: dayColor || 'var(--ink-3)' }}
            className="pin-badge mt-0.5 shrink-0"
          >
            {orderIndex}
          </div>
        ) : (
          <div
            style={{ backgroundColor: 'var(--ink-3)' }}
            className="pin-badge mt-0.5 shrink-0"
          >
            <Star className="h-3.5 w-3.5 fill-current" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          {/* Title Row */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={cat.bg}>
                  <span className="chip-dot" style={{ backgroundColor: cat.dot }} />
                  {cat.label}
                </span>
                {stop.stay_minutes > 0 && (
                  <span className="t-foot inline-flex items-center gap-1 tabular-nums">
                    <Clock className="h-3 w-3" />
                    {formatMinutes(stop.stay_minutes)}
                  </span>
                )}
                {stop.cost_estimate > 0 && (
                  <span className="t-foot tabular-nums">· 约 ¥{stop.cost_estimate}</span>
                )}
              </div>
              <h3 className="mt-1 t-headline">{stop.name}</h3>
              {stop.address && <p className="mt-0.5 truncate t-foot">{stop.address}</p>}
            </div>

            {/* Quick Nav Button */}
            <a
              href={buildAmapNavigationUrl(stop, prevStop, inboundMode || 'driving')}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="btn btn-plain btn-sm shrink-0"
              title="打开高德地图导航到此处"
            >
              <Navigation className="h-3 w-3" />
              <span>导航</span>
            </a>
          </div>

          {/* Pitfall / Closed / Reservation Warnings */}
          {(stop.closed_info || stop.reservation_note) && (
            <div
              className={`mt-2 flex items-start gap-1.5 card-quiet px-2.5 py-1.5 t-foot ${
                warning ? 'text-[var(--danger)]' : ''
              }`}
            >
              {warning && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <div className="min-w-0 space-y-0.5">
                {stop.closed_info && <p className="leading-snug">{stop.closed_info}</p>}
                {stop.reservation_note && (
                  <p className="leading-snug font-medium">{stop.reservation_note}</p>
                )}
              </div>
            </div>
          )}

          {/* Notes */}
          {stop.notes && <p className="mt-2 t-body text-[var(--ink-2)]">{stop.notes}</p>}

          {/* Cover Photo */}
          {photos.length > 0 && (
            <div className="mt-2 flex items-center gap-2">
              <img
                src={photos[0].url}
                alt=""
                loading="lazy"
                className="h-16 w-20 shrink-0 rounded-[var(--radius-m)] object-cover"
              />
              <span className="t-foot tabular-nums">{photos.length} 张图片</span>
            </div>
          )}

          {/* Edit Controls */}
          {isEditMode && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mt-2.5 flex flex-wrap items-center justify-between gap-2 hairline-t pt-2.5"
            >
              <div className="flex items-center gap-1">
                {orderIndex !== undefined && (
                  <>
                    <button
                      type="button"
                      disabled={!canMoveUp}
                      onClick={onMoveUp}
                      className="btn btn-secondary btn-icon btn-sm"
                      title="上移一站"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!canMoveDown}
                      onClick={onMoveDown}
                      className="btn btn-secondary btn-icon btn-sm"
                      title="下移一站"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                <select
                  aria-label="调整到日程或备选池"
                  value={stop.day_id || ''}
                  onChange={(e) => onAssignDay(e.target.value || null)}
                  className="field w-auto"
                >
                  <option value="">放入备选池</option>
                  {days.map((d) => (
                    <option key={d.id} value={d.id}>
                      排入 Day {d.day_index}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onEdit}
                  className="btn btn-secondary btn-sm"
                >
                  <Pencil className="h-3 w-3" />
                  <span>备注</span>
                </button>
                <button
                  type="button"
                  onClick={onDelete}
                  className="btn btn-danger btn-icon btn-sm"
                  title="删除站点"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface SegmentConnectorProps {
  segment: RouteSegment;
  isEditMode: boolean;
  hasAmapReady: boolean;
  isComputing?: boolean;
  onChangeMode: (mode: TravelMode) => void;
  onComputeRealRoute: () => void;
}

const MODE_ICONS: Record<TravelMode, React.ReactNode> = {
  walking: <Footprints className="h-3.5 w-3.5" />,
  transit: <Bus className="h-3.5 w-3.5" />,
  driving: <Car className="h-3.5 w-3.5" />,
  riding: <Bike className="h-3.5 w-3.5" />,
};

export const SegmentConnector: React.FC<SegmentConnectorProps> = ({
  segment,
  isEditMode,
  hasAmapReady,
  isComputing,
  onChangeMode,
  onComputeRealRoute,
}) => {
  const modes: TravelMode[] = ['walking', 'transit', 'driving', 'riding'];

  return (
    <div className="relative my-2 flex flex-wrap items-center justify-between gap-2 px-1 hairline-t pt-2 t-foot">
      <div className="flex items-center gap-1.5 tabular-nums">
        <span className="text-[var(--ink)]">{MODE_ICONS[segment.travel_mode]}</span>
        <span className="font-medium">
          {TRAVEL_MODE_META[segment.travel_mode]?.label || '步行'}
        </span>
        <span>·</span>
        <span className="font-semibold text-[var(--ink)]">
          {formatDurationSeconds(segment.duration_sec)}
        </span>
        <span>({formatDistance(segment.distance_m)})</span>
        <span
          className={segment.source === 'amap' ? 'chip chip-success' : 'chip'}
          title={
            segment.source === 'amap'
              ? '已使用高德路径规划并缓存至 SQLite'
              : '离线距离估算并缓存至 SQLite'
          }
        >
          {segment.source === 'amap' ? '高德缓存' : '距离估算'}
        </span>
      </div>

      {isEditMode && (
        <div className="flex items-center gap-1">
          <div className="segmented">
            {modes.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeMode(m)}
                title={TRAVEL_MODE_META[m].label}
                aria-selected={segment.travel_mode === m}
                className="segmented-item"
              >
                {MODE_ICONS[m]}
              </button>
            ))}
          </div>
          {hasAmapReady && (
            <button
              type="button"
              disabled={isComputing}
              onClick={onComputeRealRoute}
              className="btn btn-secondary btn-sm"
            >
              {isComputing ? '算路中...' : '高德实算'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
