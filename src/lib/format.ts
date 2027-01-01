import type { StopCategory, TravelMode, TripStop } from '../types';

// 分类标签统一用中性 chip（.chip），只有圆点带分类色
export const CATEGORY_META: Record<
  StopCategory,
  { label: string; bg: string; text: string; dot: string }
> = {
  scenic: { label: '景点', bg: 'chip', text: '', dot: '#0071E3' },
  food: { label: '美食', bg: 'chip', text: '', dot: '#F56300' },
  cafe: { label: '咖啡/茶', bg: 'chip', text: '', dot: '#A2845E' },
  photo: { label: '机位', bg: 'chip', text: '', dot: '#D91E4A' },
  hotel: { label: '住宿', bg: 'chip', text: '', dot: '#8944AB' },
  transport: { label: '交通', bg: 'chip', text: '', dot: '#6E6E73' },
};

export const TRAVEL_MODE_META: Record<
  TravelMode,
  { label: string; amapMode: 'walk' | 'bus' | 'car' | 'ride' }
> = {
  walking: { label: '步行', amapMode: 'walk' },
  transit: { label: '公交地铁', amapMode: 'bus' },
  driving: { label: '打车/驾车', amapMode: 'car' },
  riding: { label: '骑行', amapMode: 'ride' },
};

export function formatDurationSeconds(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function formatMinutes(minutes: number): string {
  if (!minutes || minutes <= 0) return '0 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function buildAmapNavigationUrl(
  toStop: Pick<TripStop, 'lng' | 'lat' | 'name'>,
  fromStop?: Pick<TripStop, 'lng' | 'lat' | 'name'> | null,
  travelMode: TravelMode = 'car' as TravelMode
): string {
  const mode = TRAVEL_MODE_META[travelMode]?.amapMode || 'car';
  const params = new URLSearchParams();
  if (fromStop) {
    params.set('from', `${fromStop.lng},${fromStop.lat},${fromStop.name}`);
  }
  params.set('to', `${toStop.lng},${toStop.lat},${toStop.name}`);
  params.set('mode', mode);
  params.set('policy', '0');
  params.set('coordinate', 'gaode');
  params.set('callnative', '1');
  params.set('src', 'lushu-travel');
  return `https://uri.amap.com/navigation?${params.toString()}`;
}

export function hasPitfallWarning(stop: TripStop): boolean {
  const text = `${stop.closed_info} ${stop.reservation_note}`.trim();
  const needsBooking =
    (text.includes('预约') && !text.includes('免预约') && !text.includes('无需预约')) ||
    text.includes('抢票') ||
    text.includes('现场取号');
  return Boolean(
    text.includes('闭馆') ||
      text.includes('排队') ||
      text.includes('停止入') ||
      needsBooking
  );
}
