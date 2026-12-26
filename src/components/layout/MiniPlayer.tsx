import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatDuration, getMediaUrl } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function MiniPlayer() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lastSavedRef = useRef<number>(0);

  const currentAudio = useStudioStore((s) => s.currentAudio);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const setIsPlaying = useStudioStore((s) => s.setIsPlaying);
  const playbackRate = useStudioStore((s) => s.playbackRate);
  const setPlaybackRate = useStudioStore((s) => s.setPlaybackRate);
  const volume = useStudioStore((s) => s.volume);
  const setVolume = useStudioStore((s) => s.setVolume);
  const loopMode = useStudioStore((s) => s.loopMode);
  const cycleLoopMode = useStudioStore((s) => s.cycleLoopMode);
  const abPointA = useStudioStore((s) => s.abPointA);
  const abPointB = useStudioStore((s) => s.abPointB);
  const setABPointA = useStudioStore((s) => s.setABPointA);
  const setABPointB = useStudioStore((s) => s.setABPointB);
  const skipSeconds = useStudioStore((s) => s.skipSeconds);
  const playNextTrack = useStudioStore((s) => s.playNextTrack);
  const playPrevTrack = useStudioStore((s) => s.playPrevTrack);
  const updateCurrentTrackMeta = useStudioStore((s) => s.updateCurrentTrackMeta);
  const clearAudio = useStudioStore((s) => s.clearAudio);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);

  const srcUrl = currentAudio ? getMediaUrl('listening', currentAudio.track.relativePath) : '';

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !currentAudio) return;
    el.playbackRate = playbackRate;
  }, [playbackRate, currentAudio]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
  }, [volume, muted]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !currentAudio) return;
    if (isPlaying) {
      el.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      el.pause();
    }
  }, [isPlaying, srcUrl, currentAudio, setIsPlaying]);

  if (!currentAudio) return null;

  const persistProgress = (pos: number, dur?: number, completed?: boolean) => {
    void api
      .updateTrack(currentAudio.bookId, currentAudio.track.id, {
        lastPosition: pos,
        duration: dur,
        completed,
      })
      .then(() => {
        updateCurrentTrackMeta({ lastPosition: pos, ...(dur ? { duration: dur } : {}), ...(completed !== undefined ? { completed } : {}) });
      })
      .catch(() => {});
  };

  const handleLoadedMetadata = () => {
    const el = audioRef.current;
    if (!el) return;
    setDuration(el.duration || currentAudio.track.duration || 0);
    el.playbackRate = playbackRate;
    if (currentAudio.track.lastPosition > 0 && currentAudio.track.lastPosition < el.duration - 1.5) {
      el.currentTime = currentAudio.track.lastPosition;
      setCurrentTime(currentAudio.track.lastPosition);
    }
  };

  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el) return;
    const t = el.currentTime;
    setCurrentTime(t);

    // Enforce A-B Repeat
    if (abPointA !== null && abPointB !== null && abPointB > abPointA && t >= abPointB) {
      el.currentTime = abPointA;
      setCurrentTime(abPointA);
      return;
    }

    // Persist listening position every 5 seconds
    if (Math.abs(t - lastSavedRef.current) >= 5) {
      lastSavedRef.current = t;
      persistProgress(t, el.duration || undefined);
    }
  };

  const handleEnded = () => {
    persistProgress(duration || currentTime, duration || undefined, true);
    if (loopMode === 'one' && audioRef.current) {
      audioRef.current.currentTime = 0;
      void audioRef.current.play().catch(() => {});
      return;
    }
    if (loopMode === 'all') {
      playNextTrack();
      return;
    }
    setIsPlaying(false);
  };

  const seekBy = (delta: number) => {
    const el = audioRef.current;
    if (!el) return;
    const target = Math.max(0, Math.min(duration || el.duration || 0, el.currentTime + delta));
    el.currentTime = target;
    setCurrentTime(target);
  };

  const handleToggleAB = () => {
    if (abPointA === null) {
      setABPointA(currentTime);
      pushToast(`Đặt điểm A tại ${formatDuration(currentTime)}`, 'info');
    } else if (abPointB === null) {
      if (currentTime <= abPointA + 0.5) {
        pushToast('Điểm B phải sau điểm A ít nhất 0.5 giây.', 'error');
        return;
      }
      setABPointB(currentTime);
      pushToast(`Lặp đoạn A–B (${formatDuration(abPointA)} → ${formatDuration(currentTime)})`, 'success');
    } else {
      setABPointA(null);
      setABPointB(null);
      pushToast('Đã tắt lặp đoạn A–B', 'info');
    }
  };

  const handleToggleCompleted = () => {
    const next = !currentAudio.track.completed;
    persistProgress(currentTime, duration || undefined, next);
    pushToast(next ? 'Đã đánh dấu hoàn thành bài nghe.' : 'Đã bỏ đánh dấu hoàn thành.', 'success');
  };

  const pct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const aPct = duration > 0 && abPointA !== null ? (abPointA / duration) * 100 : null;
  const bPct = duration > 0 && abPointB !== null ? (abPointB / duration) * 100 : null;

  return (
    <div className="shrink-0 border-t border-[#E2E8F0] bg-white px-4 py-2.5 dark:border-[#21262D] dark:bg-[#11161D]">
      <audio
        ref={audioRef}
        src={srcUrl}
        preload="metadata"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
      />
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Track Info */}
        <div className="flex min-w-[180px] max-w-[280px] items-center gap-3">
          {currentAudio.coverRelativePath ? (
            <img
              src={getMediaUrl('listening', currentAudio.coverRelativePath)}
              alt={currentAudio.bookTitle}
              className="h-10 w-8 shrink-0 rounded object-cover"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              {currentAudio.track.title}
            </div>
            <div className="truncate text-[11px] text-[#64748B] dark:text-[#8B949E]">
              {currentAudio.bookTitle}
              {currentAudio.track.folderPath ? ` · ${currentAudio.track.folderPath}` : ''}
            </div>
          </div>
        </div>

        {/* Center Controls + Progress */}
        <div className="flex flex-1 flex-col items-center gap-1 min-w-[280px]">
          <div className="flex items-center gap-1.5">
            <button
              onClick={playPrevTrack}
              title="Bài trước"
              className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              onClick={() => seekBy(-skipSeconds)}
              title={`Tua lùi ${skipSeconds}s`}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[11px] font-mono text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />-{skipSeconds}
            </button>
            <button
              onClick={() => setIsPlaying(!isPlaying)}
              title={isPlaying ? 'Tạm dừng' : 'Phát'}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1D4ED8] text-white hover:bg-[#1E40AF] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] cursor-pointer"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
            </button>
            <button
              onClick={() => seekBy(skipSeconds)}
              title={`Tua tiến ${skipSeconds}s`}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[11px] font-mono text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              +{skipSeconds}<RotateCw className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={playNextTrack}
              title="Bài tiếp theo"
              className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <SkipForward className="h-4 w-4" />
            </button>
            <button
              onClick={handleToggleAB}
              title="Lặp đoạn A-B"
              className={cn(
                'ml-1 rounded px-2 py-1 text-[11px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap',
                abPointA !== null
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1D4ED8]/25 dark:text-[#93C5FD]'
                  : 'text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#8B949E] dark:hover:bg-[#21262D]'
              )}
            >
              {abPointA === null ? 'A–B' : abPointB === null ? `A:${formatDuration(abPointA)}→B?` : `A–B ${formatDuration(abPointA)}–${formatDuration(abPointB)}`}
            </button>
          </div>

          <div className="flex w-full max-w-xl items-center gap-2">
            <span className="w-10 text-right font-mono text-[11px] tabular-nums text-[#64748B] dark:text-[#8B949E]">
              {formatDuration(currentTime)}
            </span>
            <div className="relative flex-1 h-2 flex items-center">
              <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] dark:bg-[#30363D] relative overflow-hidden">
                {aPct !== null && bPct !== null && (
                  <div
                    className="absolute top-0 bottom-0 bg-[#1D4ED8]/30 dark:bg-[#60A5FA]/35"
                    style={{ left: `${aPct}%`, width: `${Math.max(0, bPct - aPct)}%` }}
                  />
                )}
                <div
                  className="h-full bg-[#1D4ED8] dark:bg-[#60A5FA]"
                  style={{ width: `${Math.min(100, pct)}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={Math.min(currentTime, duration || 1)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (audioRef.current) audioRef.current.currentTime = v;
                  setCurrentTime(v);
                }}
                aria-label="Vị trí phát audio"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>
            <span className="w-10 font-mono text-[11px] tabular-nums text-[#64748B] dark:text-[#8B949E]">
              {formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* Speed, Loop, Volume, Completed, Close */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            aria-label="Tốc độ phát"
            className="h-7 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 font-mono text-[11px] text-[#0F172A] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]"
          >
            {SPEED_OPTIONS.map((sp) => (
              <option key={sp} value={sp}>
                {sp}x
              </option>
            ))}
          </select>

          <button
            onClick={cycleLoopMode}
            title={`Chế độ lặp: ${loopMode === 'off' ? 'Tắt' : loopMode === 'all' ? 'Lặp danh sách' : 'Lặp 1 bài'}`}
            className={cn(
              'rounded p-1.5 cursor-pointer',
              loopMode !== 'off'
                ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1D4ED8]/25 dark:text-[#93C5FD]'
                : 'text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#8B949E] dark:hover:bg-[#21262D]'
            )}
          >
            {loopMode === 'one' ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
          </button>

          <button
            onClick={handleToggleCompleted}
            title={currentAudio.track.completed ? 'Bỏ đánh dấu đã nghe' : 'Đánh dấu đã nghe'}
            className={cn(
              'rounded p-1.5 cursor-pointer',
              currentAudio.track.completed
                ? 'text-[#15803D] dark:text-[#4ADE80]'
                : 'text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#8B949E] dark:hover:bg-[#21262D]'
            )}
          >
            <CheckCircle2 className="h-4 w-4" />
          </button>

          <div className="hidden lg:flex items-center gap-1.5">
            <button
              onClick={() => setMuted(!muted)}
              className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#8B949E] dark:hover:bg-[#21262D] cursor-pointer"
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              aria-label="Âm lượng"
              className="w-16 accent-[#1D4ED8] dark:accent-[#60A5FA]"
            />
          </div>

          <button
            onClick={clearAudio}
            title="Đóng trình phát"
            className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#8B949E] dark:hover:bg-[#21262D] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
