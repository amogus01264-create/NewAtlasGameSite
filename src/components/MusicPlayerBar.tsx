import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Heart,
  ListMusic,
  ExternalLink,
  Loader2,
  Music2,
  X,
  Moon,
  ArrowUp,
  ArrowDown,
  Trash2,
} from 'lucide-react';
import { MusicTrack, RepeatMode } from '../types';
import { MUSIC_SOURCE_STYLES, formatDuration } from '../services/musicService';

interface MusicPlayerBarProps {
  track: MusicTrack;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTimeSec: number;
  durationSec: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  isMuted: boolean;
  isLiked: boolean;
  queueCount: number;
  queue?: MusicTrack[];
  queueIndex?: number;
  sleepTimerRemainingSec?: number | null;
  errorMessage: string | null;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (timeSec: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onToggleLike: (track: MusicTrack) => void;
  onOpenQueue: () => void;
  onSetSleepTimer?: (minutes: number | null) => void;
  onJumpToQueueIndex?: (index: number) => void;
  onMoveQueueItem?: (fromIndex: number, direction: 'up' | 'down') => void;
  onRemoveQueueItem?: (index: number) => void;
  onClearQueue?: () => void;
  onDismissError: () => void;
}

const SLEEP_OPTIONS = [
  { label: 'Off', minutes: null },
  { label: '15m', minutes: 15 },
  { label: '30m', minutes: 30 },
  { label: '45m', minutes: 45 },
  { label: '60m', minutes: 60 },
];

export const MusicPlayerBar: React.FC<MusicPlayerBarProps> = ({
  track,
  isPlaying,
  isBuffering,
  currentTimeSec,
  durationSec,
  shuffle,
  repeat,
  volume,
  isMuted,
  isLiked,
  queueCount,
  queue = [],
  queueIndex = -1,
  sleepTimerRemainingSec = null,
  errorMessage,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onChangeVolume,
  onToggleMute,
  onToggleLike,
  onOpenQueue,
  onSetSleepTimer,
  onJumpToQueueIndex,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearQueue,
  onDismissError,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [draggingTime, setDraggingTime] = useState<number | null>(null);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [queuePopoverOpen, setQueuePopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setImgFailed(false);
    setDraggingTime(null);
  }, [track.id, track.artwork]);

  useEffect(() => {
    if (!sleepOpen && !queuePopoverOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSleepOpen(false);
        setQueuePopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSleepOpen(false);
        setQueuePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [sleepOpen, queuePopoverOpen]);

  const effectiveDuration = Math.max(durationSec || track.durationSec || 0, 1);
  const displayTime = draggingTime !== null ? draggingTime : Math.min(currentTimeSec, effectiveDuration);
  const progressPct = Math.min(100, Math.max(0, (displayTime / effectiveDuration) * 100));

  const sourceStyle = MUSIC_SOURCE_STYLES[track.source] || MUSIC_SOURCE_STYLES.direct;

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${String(rem).padStart(2, '0')}`;
  };

  return (
    <div ref={popoverRef} className="fixed bottom-0 inset-x-0 z-30 select-none">
      {/* Up Next Editable Queue Popover */}
      {queuePopoverOpen && (
        <div className="absolute bottom-full right-3 sm:right-6 mb-2 w-[calc(100vw-24px)] sm:w-96 max-h-[60dvh] bg-[#140f23]/98 backdrop-blur-xl border border-[#3a2a5c] rounded-2xl shadow-[0_18px_50px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#2b2046] bg-[#1b142e]">
            <div className="flex items-center gap-2">
              <ListMusic className="w-4 h-4 text-purple-300" />
              <span className="text-xs font-bold uppercase tracking-wider text-white">
                Up Next Queue ({queue.length})
              </span>
            </div>
            <div className="flex items-center gap-2">
              {onClearQueue && queue.length > 0 && (
                <button
                  type="button"
                  onClick={onClearQueue}
                  className="text-[11px] font-semibold text-slate-400 hover:text-red-300 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setQueuePopoverOpen(false);
                  onOpenQueue();
                }}
                className="text-[11px] font-semibold text-purple-300 hover:text-white cursor-pointer"
              >
                Full View
              </button>
              <button
                type="button"
                onClick={() => setQueuePopoverOpen(false)}
                className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {queue.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Your queue is empty. Play a song to add tracks here.
              </div>
            ) : (
              queue.map((item, idx) => {
                const isCurrent = idx === queueIndex;
                return (
                  <div
                    key={`${item.id}-${idx}`}
                    className={`flex items-center gap-2 p-2 rounded-xl border transition-colors ${
                      isCurrent
                        ? 'bg-purple-900/35 border-purple-400/60'
                        : 'bg-transparent border-transparent hover:bg-[#201835]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onJumpToQueueIndex?.(idx)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-lg overflow-hidden bg-[#0e0a17] border border-[#32254c] flex items-center justify-center shrink-0">
                        {item.artwork ? (
                          <img
                            src={item.artwork}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <Music2 className="w-3.5 h-3.5 text-purple-300" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-xs font-bold truncate ${
                            isCurrent ? 'text-purple-200' : 'text-white'
                          }`}
                        >
                          {item.title}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {item.artist}
                          {isCurrent ? ' · Now Playing' : ''}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {onMoveQueueItem && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onMoveQueueItem(idx, 'up')}
                            className="p-1 rounded text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === queue.length - 1}
                            onClick={() => onMoveQueueItem(idx, 'down')}
                            className="p-1 rounded text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      {onRemoveQueueItem && (
                        <button
                          type="button"
                          onClick={() => onRemoveQueueItem(idx)}
                          className="p-1 rounded text-slate-400 hover:text-red-300 cursor-pointer"
                          title="Remove from queue"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Sleep Timer Popover */}
      {sleepOpen && onSetSleepTimer && (
        <div className="absolute bottom-full right-3 sm:right-28 mb-2 w-48 bg-[#140f23]/98 backdrop-blur-xl border border-[#3a2a5c] rounded-xl shadow-2xl p-2 space-y-1">
          <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
            <Moon className="w-3 h-3" />
            <span>Sleep Timer</span>
          </div>
          {SLEEP_OPTIONS.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => {
                onSetSleepTimer(opt.minutes);
                setSleepOpen(false);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-200 hover:bg-purple-600/35 hover:text-white transition-colors cursor-pointer"
            >
              {opt.minutes === null ? 'Turn off timer' : `Pause in ${opt.label}`}
            </button>
          ))}
        </div>
      )}

      {/* Inline playback fallback / restriction notice if needed */}
      {errorMessage && (
        <div className="bg-[#151c2b]/95 border-t border-amber-500/40 px-4 sm:px-6 py-1.5 flex items-center justify-between gap-3 text-xs text-amber-200 backdrop-blur-md">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate">{errorMessage}</span>
            <a
              href={track.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-1 font-bold underline underline-offset-2 whitespace-nowrap shrink-0 ${sourceStyle.accentClass}`}
            >
              <span>Open on {track.sourceName}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer shrink-0"
            title="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Persistent Player Bar */}
      <div className="px-3 sm:px-6 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:py-0 sm:h-20 bg-[#0b101b]/95 backdrop-blur-xl border-t border-slate-800/90 shadow-[0_-10px_30px_rgba(0,0,0,0.65)] flex flex-col gap-2 sm:grid sm:grid-cols-12 sm:items-center sm:gap-3">
        {/* Left: Track Artwork, Title, Artist & Clickable Source Site Link */}
        <div className="sm:col-span-4 flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-lg overflow-hidden bg-[#141c2c] border border-slate-700/80 flex items-center justify-center shrink-0">
            {track.artwork && !imgFailed ? (
              <img
                src={track.artwork}
                alt={track.title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Music2 className="w-5 h-5 text-purple-300" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="text-xs sm:text-sm font-bold text-white truncate">{track.title}</span>
              <button
                type="button"
                onClick={() => onToggleLike(track)}
                className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                  isLiked ? 'text-rose-400 hover:text-rose-300' : 'text-slate-400 hover:text-white'
                }`}
                title={isLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
              >
                <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-rose-400' : ''}`} />
              </button>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-slate-400 min-w-0">
              <span className="truncate">{track.artist}</span>
              <span className="text-slate-600 shrink-0">·</span>
              <a
                href={track.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                title={`Open "${track.title}" on ${track.sourceName}`}
                className={`inline-flex items-center gap-1 font-semibold hover:underline underline-offset-2 whitespace-nowrap shrink-0 transition-colors ${sourceStyle.accentClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${sourceStyle.dotClass}`} />
                <span>{track.sourceName}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {/* Mobile quick timer, queue & mute buttons */}
          <div className="flex sm:hidden items-center gap-1 shrink-0">
            {onSetSleepTimer && (
              <button
                type="button"
                onClick={() => {
                  setQueuePopoverOpen(false);
                  setSleepOpen((o) => !o);
                }}
                className={`p-2 rounded-lg border cursor-pointer ${
                  sleepTimerRemainingSec
                    ? 'bg-purple-900/50 border-purple-400/60 text-purple-200'
                    : 'bg-[#141c2c] border-slate-700/70 text-slate-200'
                }`}
                title="Sleep Timer"
              >
                <Moon className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSleepOpen(false);
                setQueuePopoverOpen((o) => !o);
              }}
              className="p-2 rounded-lg bg-[#141c2c] border border-slate-700/70 text-slate-200 cursor-pointer"
              title="Up Next Queue"
            >
              <ListMusic className="w-4 h-4 text-[#8b5cf6]" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              className="p-2 rounded-lg bg-[#141c2c] border border-slate-700/70 text-slate-200 cursor-pointer"
              title={isMuted ? 'Unmute Music' : 'Mute Music'}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-red-400" />
              ) : (
                <Volume2 className="w-4 h-4 text-slate-300" />
              )}
            </button>
          </div>
        </div>

        {/* Center: Transport Controls + Progress Bar */}
        <div className="sm:col-span-5 flex flex-col items-center justify-center gap-1 sm:gap-1.5">
          <div className="flex items-center gap-5 sm:gap-4">
            <button
              type="button"
              onClick={onToggleShuffle}
              className={`p-1.5 sm:p-1 rounded transition-colors cursor-pointer ${
                shuffle ? 'text-[#8b5cf6]' : 'text-slate-400 hover:text-white'
              }`}
              title={shuffle ? 'Shuffle On' : 'Shuffle Off'}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onPrev}
              className="p-1.5 sm:p-1 text-slate-300 hover:text-white transition-colors cursor-pointer"
              title="Previous Track"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-white hover:bg-slate-200 text-[#0b0912] flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer shrink-0"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              className="p-1.5 sm:p-1 text-slate-300 hover:text-white transition-colors cursor-pointer"
              title="Next Track"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              className={`p-1.5 sm:p-1 rounded transition-colors cursor-pointer ${
                repeat !== 'off' ? 'text-[#8b5cf6]' : 'text-slate-400 hover:text-white'
              }`}
              title={
                repeat === 'one'
                  ? 'Repeat One'
                  : repeat === 'all'
                    ? 'Repeat Queue'
                    : 'Repeat Off'
              }
            >
              {repeat === 'one' ? <Repeat1 className="w-3.5 h-3.5" /> : <Repeat className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="w-full max-w-md flex items-center gap-2">
            <span className="text-[10px] sm:text-[11px] font-mono tabular-nums text-slate-400 w-8 sm:w-9 text-right shrink-0">
              {formatDuration(displayTime)}
            </span>

            <div className="relative flex-1 h-4 flex items-center group">
              <div className="w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#8b5cf6] group-hover:bg-purple-600 transition-colors"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={effectiveDuration}
                step={1}
                value={Math.floor(displayTime)}
                onChange={(e) => setDraggingTime(Number(e.target.value))}
                onMouseUp={() => {
                  if (draggingTime !== null) {
                    onSeek(draggingTime);
                    setDraggingTime(null);
                  }
                }}
                onTouchEnd={() => {
                  if (draggingTime !== null) {
                    onSeek(draggingTime);
                    setDraggingTime(null);
                  }
                }}
                onKeyUp={() => {
                  if (draggingTime !== null) {
                    onSeek(draggingTime);
                    setDraggingTime(null);
                  }
                }}
                aria-label="Seek track position"
                className="absolute inset-0 w-full opacity-0 cursor-pointer"
              />
            </div>

            <span className="text-[11px] font-mono tabular-nums text-slate-400 w-9 shrink-0">
              {formatDuration(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* Right: Sleep Timer, Queue Popover Button & Volume Control */}
        <div className="hidden sm:flex sm:col-span-3 items-center justify-end gap-2">
          {onSetSleepTimer && (
            <button
              type="button"
              onClick={() => {
                setQueuePopoverOpen(false);
                setSleepOpen((o) => !o);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sleepTimerRemainingSec
                  ? 'bg-purple-900/50 border-purple-400/60 text-purple-200'
                  : 'bg-[#141c2c] hover:bg-[#1c273d] border-slate-700/70 text-slate-300 hover:text-white'
              }`}
              title="Sleep Timer"
            >
              <Moon className="w-3.5 h-3.5" />
              {sleepTimerRemainingSec ? (
                <span className="font-mono tabular-nums text-[11px]">
                  {formatTimer(sleepTimerRemainingSec)}
                </span>
              ) : null}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSleepOpen(false);
              setQueuePopoverOpen((o) => !o);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              queuePopoverOpen
                ? 'bg-purple-900/50 border-purple-400/60 text-white'
                : 'bg-[#141c2c] hover:bg-[#1c273d] border-slate-700/70 text-slate-300 hover:text-white'
            }`}
            title="Up Next Queue"
          >
            <ListMusic className="w-3.5 h-3.5 text-[#8b5cf6]" />
            <span>Queue</span>
            <span className="font-mono tabular-nums text-slate-400">({queueCount})</span>
          </button>

          <div className="flex items-center gap-1.5 w-24 lg:w-28">
            <button
              type="button"
              onClick={onToggleMute}
              className="p-1 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
              title={isMuted ? 'Unmute Music' : 'Mute Music'}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-red-400" />
              ) : (
                <Volume2 className="w-4 h-4 text-slate-300" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={isMuted ? 0 : volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              aria-label="Music volume"
              className="w-full accent-[#8b5cf6] cursor-pointer h-1"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
