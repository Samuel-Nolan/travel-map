import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Star, Trash2 } from 'lucide-react';
import type { StopPhoto } from '../types';

const MAX_PHOTOS = 9;

interface StopPhotoGalleryProps {
  /** 新建地点尚未落库时为 null，此时不能上传 */
  stopId: string | null;
  photos: StopPhoto[];
  canEdit: boolean;
  onUpload: (files: File[]) => Promise<void>;
  onDelete: (photoId: string) => Promise<void>;
  onSetCover: (photoId: string) => Promise<void>;
}

export const StopPhotoGallery: React.FC<StopPhotoGalleryProps> = ({
  stopId,
  photos,
  canEdit,
  onUpload,
  onDelete,
  onSetCover,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const uploadFiles = (incoming: File[]) => {
    const files = incoming
      .filter((f) => f.type.startsWith('image/'))
      .slice(0, Math.max(0, MAX_PHOTOS - photos.length));
    if (files.length === 0) return;
    void run(() => onUpload(files));
  };

  const handleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    uploadFiles(picked);
  };

  // 弹窗打开期间可直接 Ctrl+V 粘贴截图或图片文件，省去从本机查找
  useEffect(() => {
    if (!stopId || !canEdit || busy) return;
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data) return;
      let files = Array.from(data.items || [])
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file));
      if (files.length === 0) {
        files = Array.from(data.files || []).filter((f) => f.type.startsWith('image/'));
      }
      // 没有图片时保持默认行为，不影响文本框里粘贴文字
      if (files.length === 0) return;
      event.preventDefault();
      if (photos.length >= MAX_PHOTOS) {
        setError(`最多 ${MAX_PHOTOS} 张图片，请先删除再粘贴`);
        return;
      }
      uploadFiles(files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopId, canEdit, busy, photos.length]);

  if (!stopId) {
    return <p className="t-foot">保存地点后即可在这里添加图片。</p>;
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="t-foot tabular-nums">
          图片（{photos.length}/{MAX_PHOTOS}）
        </span>
        {canEdit && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={handleFiles}
            />
            <button
              type="button"
              disabled={busy || photos.length >= MAX_PHOTOS}
              onClick={() => inputRef.current?.click()}
              className="btn btn-secondary btn-sm"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{busy ? '处理中...' : '添加图片'}</span>
            </button>
          </>
        )}
      </div>

      {canEdit && photos.length < MAX_PHOTOS && (
        <p className="t-cap mt-1.5">也可以直接 Ctrl+V 粘贴截图或图片</p>
      )}

      {photos.length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {photos.map((photo) => (
            <div
              key={photo.id}
              className="relative aspect-square overflow-hidden rounded-[var(--radius-m)] bg-[var(--fill)]"
            >
              <a href={photo.url} target="_blank" rel="noreferrer" className="block h-full w-full">
                <img src={photo.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              </a>

              {photo.is_cover === 1 && (
                <span className="chip chip-accent pointer-events-none absolute left-1.5 top-1.5">
                  <Star className="h-2.5 w-2.5 fill-current" />
                  封面
                </span>
              )}

              {canEdit && (
                <div className="absolute right-1 top-1 flex gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={photo.is_cover === 1}
                    onClick={() => {
                      if (photo.is_cover === 1) return;
                      void run(() => onSetCover(photo.id));
                    }}
                    title={photo.is_cover === 1 ? '已是封面' : '设为封面'}
                    className="btn btn-overlay btn-icon btn-sm"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        photo.is_cover === 1 ? 'fill-current text-[var(--star)]' : ''
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('删除这张图片？删除后无法恢复。')) {
                        void run(() => onDelete(photo.id));
                      }
                    }}
                    title="删除图片"
                    className="btn btn-danger btn-overlay btn-icon btn-sm"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {error && <p className="t-foot mt-1.5 text-[var(--danger)]">{error}</p>}
    </div>
  );
};
