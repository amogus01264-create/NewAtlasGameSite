import React, { useEffect, useRef, useState } from 'react';
import { MusicTrack } from '../types';
import { resolveFullStream } from '../services/musicService';

interface MusicPlaybackHostProps {
  track: MusicTrack | null;
  playNonce: number;
  isPlaying: boolean;
  volume: number; // 0..100
  isMuted: boolean;
  seekSignal: { seq: number; timeSec: number } | null;
  onProgress: (currentSec: number, durationSec: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onBufferingChange: (buffering: boolean) => void;
  onTrackEnded: () => void;
  onError: (message: string | null) => void;
}

type ActiveBackend =
  | { mode: 'none' }
  | { mode: 'audio'; url: string }
  | { mode: 'youtube'; videoId: string }
  | { mode: 'soundcloud'; trackUrl: string };

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
    SC?: any;
  }
}

let ytApiPromise: Promise<any> | null = null;
function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    let settled = false;
    const finish = (yt: any) => {
      if (settled) return;
      settled = true;
      resolve(yt);
    };

    window.onYouTubeIframeAPIReady = () => {
      if (prevReady) {
        try {
          prevReady();
        } catch {}
      }
      if (window.YT && window.YT.Player) {
        finish(window.YT);
      }
    };

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        if (settled) return;
        settled = true;
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube Player API'));
      };
      document.head.appendChild(s);
    }

    const poll = window.setInterval(() => {
      if (window.YT && window.YT.Player) {
        window.clearInterval(poll);
        finish(window.YT);
      }
    }, 100);

    window.setTimeout(() => {
      window.clearInterval(poll);
      if (!settled) {
        if (window.YT && window.YT.Player) {
          finish(window.YT);
        } else {
          settled = true;
          ytApiPromise = null;
          reject(new Error('YouTube Player API timed out'));
        }
      }
    }, 8000);
  });
  return ytApiPromise;
}

let scApiPromise: Promise<any> | null = null;
function loadSoundCloudWidgetApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.SC && window.SC.Widget) return Promise.resolve(window.SC);
  if (scApiPromise) return scApiPromise;

  scApiPromise = new Promise((resolve, reject) => {
    let settled = false;
    const finish = (sc: any) => {
      if (settled) return;
      settled = true;
      resolve(sc);
    };

    const existing = document.querySelector('script[src*="w.soundcloud.com/player/api.js"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'https://w.soundcloud.com/player/api.js';
      s.async = true;
      s.onload = () => {
        if (window.SC && window.SC.Widget) finish(window.SC);
      };
      s.onerror = () => {
        if (settled) return;
        settled = true;
        scApiPromise = null;
        reject(new Error('Failed to load SoundCloud Widget API'));
      };
      document.head.appendChild(s);
    }

    const poll = window.setInterval(() => {
      if (window.SC && window.SC.Widget) {
        window.clearInterval(poll);
        finish(window.SC);
      }
    }, 100);

    window.setTimeout(() => {
      window.clearInterval(poll);
      if (!settled) {
        if (window.SC && window.SC.Widget) finish(window.SC);
        else {
          settled = true;
          scApiPromise = null;
          reject(new Error('SoundCloud Widget API timed out'));
        }
      }
    }, 8000);
  });
  return scApiPromise;
}

function getSafeHttpOrigin(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const o = window.location.origin;
    if (o && o !== 'null' && /^https?:\/\//i.test(o)) {
      return o;
    }
  } catch {}
  return undefined;
}

function buildSoundCloudWidgetUrl(trackUrl: string, autoPlay: boolean): string {
  return `https://w.soundcloud.com/player/?url=${encodeURIComponent(
    trackUrl
  )}&auto_play=${autoPlay ? 'true' : 'false'}&buying=false&liking=false&download=false&sharing=false&show_artwork=false&show_comments=false&show_playcount=false&show_user=false`;
}

export const MusicPlaybackHost: React.FC<MusicPlaybackHostProps> = ({
  track,
  playNonce,
  isPlaying,
  volume,
  isMuted,
  seekSignal,
  onProgress,
  onPlayStateChange,
  onBufferingChange,
  onTrackEnded,
  onError,
}) => {
  const [backend, setBackend] = useState<ActiveBackend>({ mode: 'none' });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytReadyRef = useRef<boolean>(false);
  const ytRetryTimersRef = useRef<number[]>([]);
  const ytBufferingSafetyRef = useRef<number | null>(null);

  const scIframeRef = useRef<HTMLIFrameElement | null>(null);
  const scWidgetRef = useRef<any>(null);
  const scReadyRef = useRef<boolean>(false);
  const scBoundRef = useRef<boolean>(false);
  const scDurationRef = useRef<number>(0);
  const scBufferingSafetyRef = useRef<number | null>(null);

  const activeTokenRef = useRef<number>(0);
  const failedYtIdsRef = useRef<Set<string>>(new Set());

  // Distinguishes intentional user pause from transient pause events during track switches
  const intentionalPlayRef = useRef<boolean>(isPlaying);
  const suppressPauseUntilRef = useRef<number>(0);
  const audioPendingPlayRef = useRef<boolean>(false);

  const callbacksRef = useRef({
    onProgress,
    onPlayStateChange,
    onBufferingChange,
    onTrackEnded,
    onError,
  });
  callbacksRef.current = {
    onProgress,
    onPlayStateChange,
    onBufferingChange,
    onTrackEnded,
    onError,
  };

  const backendRef = useRef<ActiveBackend>(backend);
  backendRef.current = backend;
  const trackRef = useRef(track);
  trackRef.current = track;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const volumeRef = useRef(isMuted ? 0 : volume);
  volumeRef.current = isMuted ? 0 : volume;

  const clearYtTimers = () => {
    for (const id of ytRetryTimersRef.current) {
      window.clearTimeout(id);
    }
    ytRetryTimersRef.current = [];
    if (ytBufferingSafetyRef.current !== null) {
      window.clearTimeout(ytBufferingSafetyRef.current);
      ytBufferingSafetyRef.current = null;
    }
  };

  const clearScTimers = () => {
    if (scBufferingSafetyRef.current !== null) {
      window.clearTimeout(scBufferingSafetyRef.current);
      scBufferingSafetyRef.current = null;
    }
  };

  const scheduleYtPlayRetries = (token: number) => {
    clearYtTimers();
    if (!intentionalPlayRef.current) return;

    const delays = [350, 900, 1800];
    for (const delay of delays) {
      const tid = window.setTimeout(() => {
        if (
          activeTokenRef.current !== token ||
          backendRef.current.mode !== 'youtube' ||
          !intentionalPlayRef.current ||
          !ytPlayerRef.current ||
          !ytReadyRef.current
        ) {
          return;
        }
        try {
          const state = Number(ytPlayerRef.current.getPlayerState?.());
          // If still UNSTARTED (-1), PAUSED (2), or CUED (5), nudge it to play
          if (state === -1 || state === 2 || state === 5) {
            ytPlayerRef.current.playVideo();
          }
        } catch {}
      }, delay);
      ytRetryTimersRef.current.push(tid);
    }

    ytBufferingSafetyRef.current = window.setTimeout(() => {
      if (activeTokenRef.current === token && backendRef.current.mode === 'youtube') {
        callbacksRef.current.onBufferingChange(false);
      }
    }, 5000);
  };

  const commitBackend = (next: ActiveBackend) => {
    backendRef.current = next;
    setBackend(next);
  };

  const stopAllOtherEngines = (keep: ActiveBackend['mode']) => {
    // Suppress spurious pause events generated by stopping the previous engine
    suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 1400);

    if (keep === 'none') {
      backendRef.current = { mode: 'none' };
    }
    if (keep !== 'audio' && audioRef.current) {
      audioPendingPlayRef.current = false;
      try {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {}
    }
    if (keep !== 'youtube') {
      clearYtTimers();
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }
    }
    if (keep !== 'soundcloud') {
      clearScTimers();
      if (scWidgetRef.current) {
        try {
          scWidgetRef.current.pause();
        } catch {}
      }
    }
  };

  // Preload YouTube & SoundCloud APIs immediately in the background so first play is fast
  useEffect(() => {
    loadYouTubeIframeApi().catch(() => {});
    loadSoundCloudWidgetApi().catch(() => {});
    return () => {
      clearYtTimers();
      clearScTimers();
    };
  }, []);

  // Resolve target playback backend whenever track or playNonce changes
  useEffect(() => {
    const token = ++activeTokenRef.current;
    failedYtIdsRef.current = new Set();
    callbacksRef.current.onError(null);
    callbacksRef.current.onProgress(0, track?.durationSec || 0);

    if (!track) {
      intentionalPlayRef.current = false;
      stopAllOtherEngines('none');
      callbacksRef.current.onBufferingChange(false);
      commitBackend({ mode: 'none' });
      return;
    }

    // Starting a track from a user click/queue advance means we intend to play
    intentionalPlayRef.current = isPlayingRef.current;
    suppressPauseUntilRef.current = Date.now() + 2000;

    if (track.playbackType === 'audio' && track.streamUrl) {
      stopAllOtherEngines('audio');
      callbacksRef.current.onBufferingChange(true);
      commitBackend({ mode: 'audio', url: track.streamUrl });
      return;
    }

    if (track.playbackType === 'youtube' && track.playbackId) {
      stopAllOtherEngines('youtube');
      callbacksRef.current.onBufferingChange(true);
      commitBackend({ mode: 'youtube', videoId: track.playbackId });
      return;
    }

    if (track.playbackType === 'soundcloud' && (track.playbackId || track.sourceUrl)) {
      stopAllOtherEngines('soundcloud');
      callbacksRef.current.onBufferingChange(true);
      commitBackend({ mode: 'soundcloud', trackUrl: track.playbackId || track.sourceUrl });
      return;
    }

    // For Spotify, Apple Music, Deezer, or snipped SoundCloud: resolve verified full-length matching audio
    stopAllOtherEngines('none');
    callbacksRef.current.onBufferingChange(true);
    commitBackend({ mode: 'none' });

    resolveFullStream(track.title, track.artist, track.durationSec || 0)
      .then((resolved) => {
        if (activeTokenRef.current !== token) return;
        suppressPauseUntilRef.current = Date.now() + 1800;
        if (resolved.playbackType === 'audio' && resolved.streamUrl) {
          commitBackend({ mode: 'audio', url: resolved.streamUrl });
        } else if (resolved.playbackType === 'youtube' && resolved.playbackId) {
          commitBackend({ mode: 'youtube', videoId: resolved.playbackId });
        } else if (track.previewUrl) {
          commitBackend({ mode: 'audio', url: track.previewUrl });
          callbacksRef.current.onError(
            `Full track embed unavailable — playing 30s official preview. Click "${track.sourceName}" for the full song.`
          );
        } else {
          intentionalPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayStateChange(false);
          callbacksRef.current.onError(
            `Direct playback unavailable here — click "${track.sourceName}" to open on site.`
          );
        }
      })
      .catch(() => {
        if (activeTokenRef.current !== token) return;
        if (track.previewUrl) {
          commitBackend({ mode: 'audio', url: track.previewUrl });
          callbacksRef.current.onError(
            `Full track embed unavailable — playing 30s official preview. Click "${track.sourceName}" for the full song.`
          );
        } else {
          intentionalPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayStateChange(false);
          callbacksRef.current.onError(`Unable to stream right now — click "${track.sourceName}" to listen directly.`);
        }
      });
  }, [track?.id, playNonce]);

  // Keep intentionalPlayRef in sync when user toggles Play/Pause explicitly
  useEffect(() => {
    intentionalPlayRef.current = isPlaying;
    if (isPlaying) {
      suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 900);
    }
  }, [isPlaying]);

  // 1. Native <audio> engine
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || backend.mode !== 'audio') return;

    audio.src = backend.url;
    audio.volume = Math.max(0, Math.min(1, volumeRef.current / 100));

    if (intentionalPlayRef.current) {
      audioPendingPlayRef.current = true;
      audio
        .play()
        .then(() => {
          audioPendingPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayStateChange(true);
        })
        .catch((err: any) => {
          if (err?.name === 'AbortError') {
            // Browser interrupted play while loading new source; onCanPlay will retry automatically
            return;
          }
          audioPendingPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
          if (err?.name === 'NotAllowedError') {
            intentionalPlayRef.current = false;
            callbacksRef.current.onPlayStateChange(false);
          }
        });
    } else {
      audioPendingPlayRef.current = false;
    }
  }, [backend]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || backend.mode !== 'audio') return;
    if (isPlaying) {
      audioPendingPlayRef.current = true;
      audio
        .play()
        .then(() => {
          audioPendingPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
        })
        .catch((err: any) => {
          if (err?.name === 'AbortError') return;
          audioPendingPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
          if (err?.name === 'NotAllowedError') {
            intentionalPlayRef.current = false;
            callbacksRef.current.onPlayStateChange(false);
          }
        });
    } else {
      audioPendingPlayRef.current = false;
      audio.pause();
    }
  }, [isPlaying, backend.mode]);

  // 2. YouTube IFrame Player engine
  useEffect(() => {
    if (backend.mode !== 'youtube') return;
    let cancelled = false;
    const videoId = backend.videoId;
    const effectToken = activeTokenRef.current;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || activeTokenRef.current !== effectToken) return;
        suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 1800);

        if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.setVolume(volumeRef.current);
            if (intentionalPlayRef.current) {
              ytPlayerRef.current.loadVideoById({ videoId, startSeconds: 0 });
              ytPlayerRef.current.playVideo();
              scheduleYtPlayRetries(effectToken);
            } else {
              ytPlayerRef.current.cueVideoById({ videoId, startSeconds: 0 });
              callbacksRef.current.onBufferingChange(false);
            }
            return;
          } catch {}
        }

        if (!ytMountRef.current) return;
        ytMountRef.current.innerHTML = '';
        const div = document.createElement('div');
        ytMountRef.current.appendChild(div);
        ytReadyRef.current = false;

        const safeOrigin = getSafeHttpOrigin();

        ytPlayerRef.current = new YT.Player(div, {
          width: '200',
          height: '200',
          host: 'https://www.youtube-nocookie.com',
          videoId,
          playerVars: {
            autoplay: intentionalPlayRef.current ? 1 : 0,
            controls: 0,
            disablekb: 1,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            ...(safeOrigin ? { origin: safeOrigin } : {}),
          },
          events: {
            onReady: (ev: any) => {
              ytReadyRef.current = true;
              if (backendRef.current.mode !== 'youtube') return;
              try {
                ev.target.setVolume(volumeRef.current);
                if (intentionalPlayRef.current) {
                  suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 1500);
                  ev.target.playVideo();
                  scheduleYtPlayRetries(activeTokenRef.current);
                } else {
                  callbacksRef.current.onBufferingChange(false);
                }
              } catch {
                callbacksRef.current.onBufferingChange(false);
              }
            },
            onStateChange: (ev: any) => {
              if (backendRef.current.mode !== 'youtube') return;
              const s = ev.data;
              if (s === 1) {
                // Playing
                clearYtTimers();
                callbacksRef.current.onBufferingChange(false);
                callbacksRef.current.onPlayStateChange(true);
              } else if (s === 3) {
                // Buffering
                callbacksRef.current.onBufferingChange(true);
              } else if (s === 5 || s === -1) {
                // Cued or Unstarted: kick off playback immediately if user expects it to play
                if (intentionalPlayRef.current) {
                  try {
                    ev.target.playVideo();
                  } catch {}
                } else {
                  callbacksRef.current.onBufferingChange(false);
                }
              } else if (s === 2) {
                // Paused: ignore transient pause events fired while switching/starting a track
                if (Date.now() < suppressPauseUntilRef.current && intentionalPlayRef.current) {
                  try {
                    ev.target.playVideo();
                  } catch {}
                  return;
                }
                clearYtTimers();
                callbacksRef.current.onBufferingChange(false);
                callbacksRef.current.onPlayStateChange(false);
              } else if (s === 0) {
                // Ended
                clearYtTimers();
                callbacksRef.current.onTrackEnded();
              }
            },
            onError: () => {
              clearYtTimers();
              const curBackend = backendRef.current;
              const t = trackRef.current;
              if (curBackend.mode !== 'youtube' || !t) return;

              failedYtIdsRef.current.add(curBackend.videoId);
              const excluded = Array.from(failedYtIdsRef.current);
              const skipYt = excluded.length >= 3;
              const callToken = activeTokenRef.current;

              // Try next verified embeddable match for this exact song before preview fallback
              resolveFullStream(t.title, t.artist, t.durationSec || 0, excluded, skipYt)
                .then((fallback) => {
                  if (activeTokenRef.current !== callToken) return;
                  suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 1800);
                  if (
                    fallback.playbackType === 'youtube' &&
                    fallback.playbackId &&
                    !failedYtIdsRef.current.has(fallback.playbackId)
                  ) {
                    commitBackend({ mode: 'youtube', videoId: fallback.playbackId });
                  } else if (fallback.playbackType === 'audio' && fallback.streamUrl) {
                    stopAllOtherEngines('audio');
                    commitBackend({ mode: 'audio', url: fallback.streamUrl });
                  } else if (t.previewUrl) {
                    stopAllOtherEngines('audio');
                    commitBackend({ mode: 'audio', url: t.previewUrl });
                    callbacksRef.current.onError(
                      `Full embed restricted — playing 30s official preview. Click "${t.sourceName}" for the full song.`
                    );
                  } else {
                    intentionalPlayRef.current = false;
                    callbacksRef.current.onBufferingChange(false);
                    callbacksRef.current.onPlayStateChange(false);
                    callbacksRef.current.onError(
                      `Playback restricted for this upload — click "${t.sourceName}" to play on the original site.`
                    );
                  }
                })
                .catch(() => {
                  if (activeTokenRef.current !== callToken) return;
                  if (t.previewUrl) {
                    stopAllOtherEngines('audio');
                    commitBackend({ mode: 'audio', url: t.previewUrl });
                    callbacksRef.current.onError(
                      `Full embed restricted — playing 30s official preview. Click "${t.sourceName}" for the full song.`
                    );
                  } else {
                    intentionalPlayRef.current = false;
                    callbacksRef.current.onBufferingChange(false);
                    callbacksRef.current.onPlayStateChange(false);
                    callbacksRef.current.onError(
                      `Playback restricted — click "${t.sourceName}" to listen on site.`
                    );
                  }
                });
            },
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onError('YouTube player unavailable right now.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [backend]);

  useEffect(() => {
    if (backend.mode !== 'youtube' || !ytPlayerRef.current || !ytReadyRef.current) return;
    try {
      if (isPlaying) {
        ytPlayerRef.current.playVideo();
        scheduleYtPlayRetries(activeTokenRef.current);
      } else {
        clearYtTimers();
        ytPlayerRef.current.pauseVideo();
      }
    } catch {}
  }, [isPlaying, backend.mode]);

  // Poll YouTube progress smoothly while active
  useEffect(() => {
    if (backend.mode !== 'youtube') return;
    const timer = setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current || backendRef.current.mode !== 'youtube') return;
      try {
        const cur = Number(p.getCurrentTime?.() || 0);
        const reportedDur = Number(p.getDuration?.() || 0);
        const dur = reportedDur > 0 ? reportedDur : trackRef.current?.durationSec || 0;
        if (dur > 0 || cur > 0) {
          callbacksRef.current.onProgress(cur, dur);
        }
      } catch {}
    }, 300);
    return () => clearInterval(timer);
  }, [backend.mode]);

  // 3. SoundCloud Widget engine (reuses single iframe/widget instance for fast switches)
  useEffect(() => {
    if (backend.mode !== 'soundcloud') return;
    let cancelled = false;
    const token = activeTokenRef.current;
    const trackUrl = backend.trackUrl;
    const iframe = scIframeRef.current;
    if (!iframe) return;

    suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 2000);
    scDurationRef.current = trackRef.current?.durationSec || 0;
    clearScTimers();

    scBufferingSafetyRef.current = window.setTimeout(() => {
      if (activeTokenRef.current === token && backendRef.current.mode === 'soundcloud') {
        callbacksRef.current.onBufferingChange(false);
      }
    }, 5000);

    // Fast path: reuse existing SoundCloud widget
    if (scWidgetRef.current && scReadyRef.current && scBoundRef.current) {
      try {
        scWidgetRef.current.load(trackUrl, {
          auto_play: intentionalPlayRef.current,
          buying: false,
          liking: false,
          download: false,
          sharing: false,
          show_artwork: false,
          show_comments: false,
          show_playcount: false,
          show_user: false,
          callback: () => {
            if (cancelled || activeTokenRef.current !== token) return;
            try {
              scWidgetRef.current?.setVolume(volumeRef.current);
              scWidgetRef.current?.getDuration((ms: number) => {
                if (ms > 0) scDurationRef.current = ms / 1000;
              });
              if (intentionalPlayRef.current) {
                scWidgetRef.current?.play();
              } else {
                callbacksRef.current.onBufferingChange(false);
              }
            } catch {}
          },
        });
        return () => {
          cancelled = true;
        };
      } catch {}
    }

    // Start loading SC Widget API in parallel with iframe navigation
    const apiPromise = loadSoundCloudWidgetApi();
    const attachWidget = () => {
      apiPromise
        .then((SC) => {
          if (cancelled || activeTokenRef.current !== token || !scIframeRef.current) return;
          if (scBoundRef.current && scWidgetRef.current) return;

          const widget = SC.Widget(scIframeRef.current);
          scWidgetRef.current = widget;
          scBoundRef.current = true;

          widget.bind(SC.Widget.Events.READY, () => {
            scReadyRef.current = true;
            if (backendRef.current.mode !== 'soundcloud') return;
            try {
              widget.setVolume(volumeRef.current);
              widget.getDuration((ms: number) => {
                if (ms > 0) scDurationRef.current = ms / 1000;
              });
              if (intentionalPlayRef.current) {
                suppressPauseUntilRef.current = Math.max(suppressPauseUntilRef.current, Date.now() + 1200);
                widget.play();
              } else {
                callbacksRef.current.onBufferingChange(false);
              }
            } catch {
              callbacksRef.current.onBufferingChange(false);
            }
          });

          widget.bind(SC.Widget.Events.PLAY, () => {
            if (backendRef.current.mode !== 'soundcloud') return;
            clearScTimers();
            callbacksRef.current.onBufferingChange(false);
            callbacksRef.current.onPlayStateChange(true);
            try {
              widget.getDuration((ms: number) => {
                if (ms > 0) scDurationRef.current = ms / 1000;
              });
            } catch {}
          });

          widget.bind(SC.Widget.Events.PAUSE, () => {
            if (backendRef.current.mode !== 'soundcloud') return;
            if (Date.now() < suppressPauseUntilRef.current && intentionalPlayRef.current) {
              try {
                widget.play();
              } catch {}
              return;
            }
            clearScTimers();
            callbacksRef.current.onBufferingChange(false);
            callbacksRef.current.onPlayStateChange(false);
          });

          widget.bind(SC.Widget.Events.PLAY_PROGRESS, (ev: any) => {
            if (backendRef.current.mode !== 'soundcloud') return;
            const posSec = (Number(ev?.currentPosition) || 0) / 1000;
            callbacksRef.current.onProgress(posSec, scDurationRef.current || trackRef.current?.durationSec || 0);
          });

          widget.bind(SC.Widget.Events.FINISH, () => {
            if (backendRef.current.mode !== 'soundcloud') return;
            clearScTimers();
            callbacksRef.current.onTrackEnded();
          });

          widget.bind(SC.Widget.Events.ERROR, () => {
            if (backendRef.current.mode !== 'soundcloud') return;
            clearScTimers();
            callbacksRef.current.onBufferingChange(false);
            callbacksRef.current.onError('SoundCloud stream unavailable — click SoundCloud link to open.');
          });
        })
        .catch(() => {
          if (!cancelled) {
            clearScTimers();
            callbacksRef.current.onBufferingChange(false);
            callbacksRef.current.onError('SoundCloud player unavailable right now.');
          }
        });
    };

    iframe.addEventListener('load', attachWidget, { once: true });
    iframe.src = buildSoundCloudWidgetUrl(trackUrl, intentionalPlayRef.current);

    return () => {
      cancelled = true;
      iframe.removeEventListener('load', attachWidget);
    };
  }, [backend]);

  useEffect(() => {
    if (backend.mode !== 'soundcloud' || !scWidgetRef.current) return;
    try {
      if (isPlaying) scWidgetRef.current.play();
      else {
        clearScTimers();
        scWidgetRef.current.pause();
      }
    } catch {}
  }, [isPlaying, backend.mode]);

  // Synchronize Volume across all 3 engines
  useEffect(() => {
    const effective = isMuted ? 0 : Math.max(0, Math.min(100, volume));
    if (audioRef.current) {
      audioRef.current.volume = effective / 100;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.setVolume(effective);
      } catch {}
    }
    if (scWidgetRef.current) {
      try {
        scWidgetRef.current.setVolume(effective);
      } catch {}
    }
  }, [volume, isMuted]);

  // Synchronize Seek across all 3 engines
  useEffect(() => {
    if (!seekSignal) return;
    const t = Math.max(0, seekSignal.timeSec);
    if (backend.mode === 'audio' && audioRef.current) {
      try {
        audioRef.current.currentTime = t;
      } catch {}
    } else if (backend.mode === 'youtube' && ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.seekTo(t, true);
      } catch {}
    } else if (backend.mode === 'soundcloud' && scWidgetRef.current) {
      try {
        scWidgetRef.current.seekTo(t * 1000);
      } catch {}
    }
  }, [seekSignal?.seq]);

  return (
    <div
      className="fixed bottom-0 right-0 w-[200px] h-[200px] opacity-[0.001] pointer-events-none overflow-hidden z-0"
      aria-hidden="true"
    >
      <audio
        ref={audioRef}
        preload="auto"
        onCanPlay={() => {
          if (backendRef.current.mode !== 'audio') return;
          if (audioPendingPlayRef.current && intentionalPlayRef.current && audioRef.current) {
            audioRef.current
              .play()
              .then(() => {
                audioPendingPlayRef.current = false;
                callbacksRef.current.onBufferingChange(false);
                callbacksRef.current.onPlayStateChange(true);
              })
              .catch((err: any) => {
                if (err?.name === 'AbortError') return;
                audioPendingPlayRef.current = false;
                callbacksRef.current.onBufferingChange(false);
                if (err?.name === 'NotAllowedError') {
                  intentionalPlayRef.current = false;
                  callbacksRef.current.onPlayStateChange(false);
                }
              });
            return;
          }
          callbacksRef.current.onBufferingChange(false);
        }}
        onPlaying={() => {
          if (backendRef.current.mode !== 'audio') return;
          audioPendingPlayRef.current = false;
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayStateChange(true);
        }}
        onPause={() => {
          if (backendRef.current.mode !== 'audio') return;
          const el = audioRef.current;
          if (!el || el.ended || el.readyState === 0) return;
          if (Date.now() < suppressPauseUntilRef.current && intentionalPlayRef.current) return;
          callbacksRef.current.onPlayStateChange(false);
        }}
        onWaiting={() => {
          if (backendRef.current.mode === 'audio') callbacksRef.current.onBufferingChange(true);
        }}
        onTimeUpdate={(e) => {
          if (backendRef.current.mode !== 'audio') return;
          const el = e.currentTarget;
          callbacksRef.current.onProgress(
            el.currentTime || 0,
            Number.isFinite(el.duration) && el.duration > 0
              ? el.duration
              : trackRef.current?.durationSec || 0
          );
        }}
        onEnded={() => {
          if (backendRef.current.mode === 'audio') callbacksRef.current.onTrackEnded();
        }}
        onError={() => {
          if (backendRef.current.mode !== 'audio') return;
          audioPendingPlayRef.current = false;
          const t = trackRef.current;
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayStateChange(false);
          if (t) {
            callbacksRef.current.onError(
              `Audio stream failed — click "${t.sourceName}" to open on site.`
            );
          }
        }}
      />
      <div ref={ytMountRef} />
      <iframe
        ref={scIframeRef}
        title="SoundCloud Audio Bridge"
        width="200"
        height="166"
        allow="autoplay"
      />
    </div>
  );
};
