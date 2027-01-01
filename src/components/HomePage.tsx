import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus, Sparkles } from 'lucide-react';
import type { TripSummary } from '../types';

interface HomePageProps {
  trips: TripSummary[];
  loading: boolean;
  onOpenTrip: (slug: string) => void;
  onCreateTrip: () => void;
}

const FEATURES = [
  {
    title: '先进备选池，再排每天',
    body: '刷攻略看到的店先丢进备选池，看清空间分布后按顺路程度排进 Day 1、Day 2，步行、地铁、驾车自由混排。',
  },
  {
    title: '一条链接看，一个暗号改',
    body: '分享给朋友默认只读；输入约定暗号即可共同打点、排序、写备注、传照片，误删了还能一键撤销。',
  },
  {
    title: '没网也能看的地图',
    body: '内置离线矢量画布，零配置直接跑；接入高德 Key 后切换实景底图，到了当地一键唤起高德导航。',
  },
];

export const HomePage: React.FC<HomePageProps> = ({
  trips,
  loading,
  onOpenTrip,
  onCreateTrip,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const updateArrows = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    setCanPrev(rail.scrollLeft > 4);
    setCanNext(rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateArrows();
    const rail = railRef.current;
    if (!rail) return;
    rail.addEventListener('scroll', updateArrows, { passive: true });
    const observer = new ResizeObserver(updateArrows);
    observer.observe(rail);
    return () => {
      rail.removeEventListener('scroll', updateArrows);
      observer.disconnect();
    };
  }, [updateArrows, trips, loading]);

  const scrollByCard = (direction: 1 | -1) => {
    const rail = railRef.current;
    if (!rail) return;
    const card = rail.querySelector<HTMLElement>('.home-trip');
    const step = card ? card.offsetWidth + 20 : rail.clientWidth;
    rail.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="home min-h-full">
      <header className="home-nav">
        <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between px-5 sm:px-8">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[var(--home-accent)]" />
            <span className="home-wordmark">路书地图</span>
          </div>
          <div className="flex items-center gap-3 sm:gap-5">
            <a href="#trips" className="home-link hidden sm:inline">
              城市路书
            </a>
            <button type="button" onClick={onCreateTrip} className="home-btn home-btn-outline">
              <Plus className="h-4 w-4" />
              新建路书
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] px-5 sm:px-8">
        <section className="py-14 text-center sm:py-24">
          <h1 className="home-display mx-auto max-w-[1100px]">
            {'把下一趟旅行，'}
            <br className="sm:hidden" />
            {'画在一张地图上'}
          </h1>
          <p className="home-sub mx-auto mt-5 max-w-[820px]">
            备选池、每日路线、只读分享与暗号协作，都在一本路书里排好。
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button type="button" onClick={onCreateTrip} className="home-btn home-btn-primary">
              开始新的路书
            </button>
            <a href="#trips" className="home-btn home-btn-outline">
              浏览城市路书
            </a>
          </div>
        </section>

        <section id="trips" className="home-section">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="home-title">选择城市路书</h2>
              <p className="home-body mt-3">点进去是只读分享视角，输入暗号即可协作编辑。</p>
            </div>
            <span className="home-meta shrink-0 tabular-nums">{trips.length} 本路书</span>
          </div>

          {loading ? (
            <p className="home-body py-10 text-center">正在读取本机路书…</p>
          ) : trips.length === 0 ? (
            <div className="home-trip mt-8 p-7">
              <h3 className="home-card-title">还没有路书</h3>
              <p className="home-body mt-2">从一座城市开始，建一本属于你们的旅行路书。</p>
              <div className="mt-6">
                <button
                  type="button"
                  onClick={onCreateTrip}
                  className="home-btn home-btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  新建路书
                </button>
              </div>
            </div>
          ) : (
            <>
              <div ref={railRef} className="home-rail mt-8">
                {trips.map((trip) => (
                  <button
                    key={trip.slug}
                    type="button"
                    onClick={() => onOpenTrip(trip.slug)}
                    className="home-trip text-left"
                  >
                    <div className="home-trip-photo">
                      {trip.cover_url && (
                        <img src={trip.cover_url} alt="" loading="lazy" />
                      )}
                      <span className="home-trip-city">{trip.city}</span>
                      <span className="home-trip-open">
                        <ArrowUpRight className="h-4 w-4" />
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => scrollByCard(-1)}
                  disabled={!canPrev}
                  aria-label="上一本路书"
                  className="home-arrow"
                >
                  <ChevronLeft className="h-4.5 w-4.5" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollByCard(1)}
                  disabled={!canNext}
                  aria-label="下一本路书"
                  className="home-arrow"
                >
                  <ChevronRight className="h-4.5 w-4.5" />
                </button>
              </div>
            </>
          )}
        </section>

        <section className="home-section">
          <h2 className="home-title">它能帮你做什么</h2>
          <div className="mt-8 grid gap-8 sm:grid-cols-3">
            {FEATURES.map((feature) => (
              <div key={feature.title}>
                <h3 className="home-card-title">{feature.title}</h3>
                <p className="home-body mt-2">{feature.body}</p>
              </div>
            ))}
          </div>
        </section>

        <footer className="home-footer">
          <p className="home-meta">
            数据保存在本机 SQLite（data/travel.db），无需注册。离线矢量画布零配置可用，配置高德 Key 后切换实景底图。
          </p>
        </footer>
      </main>
    </div>
  );
};
