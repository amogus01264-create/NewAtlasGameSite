import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { CustomGame, MusicTrack } from '../types';
import {
  Maximize2,
  Minimize2,
  ArrowLeft,
  RefreshCw,
  ExternalLink,
  EyeOff,
  ShieldCheck,
  Zap,
  AlertCircle,
  Radio,
  Loader2,
  Volume2,
  VolumeX,
  Pause,
  Play,
  SkipForward,
  Music2,
  Save,
  RotateCcw,
  Check,
  X,
} from 'lucide-react';
import { sounds } from '../services/soundEffects';
import { closeCurrentTab } from '../services/tabCloak';
import { UserProfile, GameProgressRecord } from '../types';
import {
  captureSameOriginIframeStorage,
  getGameProgressForGame,
  isIframeSameOrigin,
  restoreSameOriginIframeStorage,
  saveGameProgressCheckpoint,
} from '../services/progressService';

interface GameRunnerModalProps {
  game: CustomGame;
  userProfile?: UserProfile | null;
  onClose: () => void;
  onTriggerStealth: () => void;
  onStartStream?: (game: CustomGame) => void;
  onProgressSaved?: (record: GameProgressRecord) => void;
  currentTrack?: MusicTrack | null;
  isMusicPlaying?: boolean;
  onToggleMusicPlay?: () => void;
  onMusicNext?: () => void;
}

export const GameRunnerModal: React.FC<GameRunnerModalProps> = ({
  game,
  userProfile = null,
  onClose,
  onTriggerStealth,
  onStartStream,
  onProgressSaved,
  currentTrack = null,
  isMusicPlaying = false,
  onToggleMusicPlay,
  onMusicNext,
}) => {
  const [key, setKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [isGameMuted, setIsGameMuted] = useState(false);
  const [muteNote, setMuteNote] = useState<string | null>(null);
  const [progressPanelOpen, setProgressPanelOpen] = useState(false);
  const [savedRecord, setSavedRecord] = useState<GameProgressRecord | null>(null);
  const [progressLabel, setProgressLabel] = useState('');
  const [progressNote, setProgressNote] = useState('');
  const [isSavingProgress, setIsSavingProgress] = useState(false);
  const [frameSameOrigin, setFrameSameOrigin] = useState(false);
  const [progressFeedback, setProgressFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const hasRawHtml = Boolean(game.htmlContent && game.htmlContent.trim().length > 0);
  const isLocalFile =
    hasRawHtml ||
    ((game.url.startsWith('/') || game.url.startsWith('./')) &&
      !game.url.startsWith('/api/'));
  const isCatalogProxyOnly = game.url.startsWith('/api/catalog/proxy/');
  const resolvedProxyUrl = useMemo(() => {
    if (game.proxyPath && game.proxyPath.startsWith('/api/')) {
      return game.proxyPath;
    }
    if (isCatalogProxyOnly) {
      return game.url;
    }
    if (game.truffledPath && game.truffledPath.startsWith('/')) {
      return `/api/catalog/proxy/truffled${game.truffledPath}`;
    }
    try {
      const parsed = new URL(game.url);
      if (parsed.origin === 'https://truffled.lol') {
        return `/api/catalog/proxy/truffled${parsed.pathname}${parsed.search}`;
      }
      if (parsed.origin === 'https://selenite-cc.github.io' && parsed.pathname.startsWith('/selenite-old/')) {
        return `/api/catalog/proxy/selenite${parsed.pathname.slice('/selenite-old'.length)}${parsed.search}`;
      }
      if (parsed.origin === 'https://3kh0.github.io') {
        return `/api/catalog/proxy/3kh0${parsed.pathname}${parsed.search}`;
      }
    } catch {}
    return null;
  }, [game.proxyPath, game.truffledPath, game.url, isCatalogProxyOnly]);

  const [useProxy, setUseProxy] = useState<boolean>(() => {
    if (isLocalFile) return false;
    if (isCatalogProxyOnly) return true;
    return game.launchMode === 'proxy';
  });
  const [showTroubleshooter, setShowTroubleshooter] = useState(false);

  // Best-effort same-origin iframe media mute
  const applyIframeMute = useCallback((muted: boolean): boolean => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return false;
      const media = doc.querySelectorAll('audio, video');
      media.forEach((el) => {
        (el as HTMLMediaElement).muted = muted;
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleToggleGameMute = () => {
    const next = !isGameMuted;
    setIsGameMuted(next);
    const ok = applyIframeMute(next);
    if (!ok) {
      setMuteNote('Some external games block browser mute — use the game’s own audio toggle.');
    } else {
      setMuteNote(next ? 'Game audio muted.' : 'Game audio unmuted.');
    }
    sounds.playSelect();
  };

  useEffect(() => {
    if (!muteNote) return;
    const t = window.setTimeout(() => setMuteNote(null), 2600);
    return () => window.clearTimeout(t);
  }, [muteNote]);

  // Load saved account progress for this game on open
  useEffect(() => {
    let cancelled = false;
    if (!userProfile || userProfile.isGuest) {
      setSavedRecord(null);
      setProgressLabel('');
      setProgressNote('');
      return;
    }
    getGameProgressForGame(userProfile.gamertag, game.id)
      .then((rec) => {
        if (cancelled || !rec) return;
        setSavedRecord(rec);
        setProgressLabel(rec.progressLabel || '');
        setProgressNote(rec.note || '');
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [userProfile?.gamertag, userProfile?.isGuest, game.id]);

  const handleSaveProgress = async () => {
    if (!userProfile || userProfile.isGuest) {
      setMuteNote('Sign in to an account to save game progress.');
      sounds.playBack();
      return;
    }
    setIsSavingProgress(true);
    setProgressFeedback(null);
    try {
      const captured = captureSameOriginIframeStorage(iframeRef.current);
      const record = await saveGameProgressCheckpoint(userProfile.gamertag, game, {
        progressLabel,
        note: progressNote,
        saveData: captured && captured.keyCount > 0 ? captured.serialized : null,
      });
      setSavedRecord(record);
      if (onProgressSaved) onProgressSaved(record);
      sounds.playSelect();
      setProgressFeedback({
        type: 'ok',
        text:
          captured && captured.keyCount > 0
            ? `Saved checkpoint + ${captured.keyCount} browser save ${captured.keyCount === 1 ? 'key' : 'keys'} to your account!`
            : 'Saved checkpoint & progress note to your account!',
      });
    } catch (err: any) {
      sounds.playBack();
      setProgressFeedback({
        type: 'err',
        text: err?.message || 'Could not save progress right now.',
      });
    } finally {
      setIsSavingProgress(false);
    }
  };

  const handleRestoreBrowserSave = () => {
    if (!savedRecord?.saveData) return;
    const res = restoreSameOriginIframeStorage(iframeRef.current, savedRecord.saveData);
    if (res.restored) {
      sounds.playSelect();
      setProgressFeedback({
        type: 'ok',
        text: `Restored ${res.keyCount} save ${res.keyCount === 1 ? 'key' : 'keys'} — reloading game...`,
      });
      window.setTimeout(() => setKey((k) => k + 1), 300);
    } else {
      sounds.playBack();
      setProgressFeedback({
        type: 'err',
        text: res.error || 'Could not restore browser save for this game.',
      });
    }
  };

  // Shift+P pauses/resumes without conflicting with global Panic/Stealth (P / `)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.shiftKey && (e.key === 'P' || e.key === 'p') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setIsPaused((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Generate instant local blob URL for raw HTML games
  const localBlobUrl = useMemo(() => {
    if (!game.htmlContent) return null;
    try {
      const blob = new Blob([game.htmlContent], { type: 'text/html;charset=utf-8' });
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }, [game.htmlContent]);

  useEffect(() => {
    return () => {
      if (localBlobUrl) {
        URL.revokeObjectURL(localBlobUrl);
      }
    };
  }, [localBlobUrl]);

  // DNS preconnect for target URL to speed up TTFB
  useEffect(() => {
    if (!game.url || game.url.startsWith('/') || game.url.startsWith('blob:')) return;
    try {
      const parsed = new URL(game.url);
      const preconnectLink = document.createElement('link');
      preconnectLink.rel = 'preconnect';
      preconnectLink.href = parsed.origin;
      preconnectLink.crossOrigin = 'anonymous';

      const dnsLink = document.createElement('link');
      dnsLink.rel = 'dns-prefetch';
      dnsLink.href = parsed.origin;

      document.head.appendChild(preconnectLink);
      document.head.appendChild(dnsLink);

      return () => {
        try {
          document.head.removeChild(preconnectLink);
          document.head.removeChild(dnsLink);
        } catch {}
      };
    } catch {}
  }, [game.url]);

  // Reset loading state on reload
  useEffect(() => {
    setIsLoading(true);
    const timer = setTimeout(() => setIsLoading(false), 5000);
    return () => clearTimeout(timer);
  }, [key, useProxy]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const buildProxiedUrl = () => {
    if (resolvedProxyUrl) {
      return resolvedProxyUrl;
    }
    return `/api/proxy?url=${encodeURIComponent(game.url)}`;
  };

  // Cloaked Tab launcher
  const openCloakedWindow = () => {
    sounds.playLaunch();
    const resolvedUrl =
      localBlobUrl ||
      (isLocalFile
        ? window.location.origin + game.url
        : useProxy || isCatalogProxyOnly
          ? window.location.origin + buildProxiedUrl()
          : game.url);
    try {
      const win = window.open('about:blank', '_blank');
      if (!win) {
        window.open(resolvedUrl, '_blank');
        return;
      }
      win.document.title = game.title || 'Google Classroom';
      const iframe = win.document.createElement('iframe');
      iframe.style.width = '100vw';
      iframe.style.height = '100vh';
      iframe.style.border = 'none';
      iframe.style.position = 'fixed';
      iframe.style.top = '0';
      iframe.style.left = '0';
      if (game.htmlContent) {
        iframe.srcdoc = game.htmlContent;
      } else {
        iframe.src = resolvedUrl;
      }
      win.document.body.style.margin = '0';
      win.document.body.appendChild(iframe);

      closeCurrentTab(true);
    } catch {
      window.open(resolvedUrl, '_blank');
    }
  };

  const currentIframeSrc = localBlobUrl
    ? localBlobUrl
    : isCatalogProxyOnly
      ? game.url
      : useProxy && !isLocalFile
        ? buildProxiedUrl()
        : game.url;

  return (
    <div className="fixed inset-0 h-[100dvh] z-50 flex flex-col bg-[#07050c] select-none">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-5 py-2 sm:py-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] bg-[#120d1d] border-b border-[#2c2142] shadow-md z-20">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              sounds.playBack();
              onClose();
            }}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-[#221938] hover:bg-[#2d2148] text-slate-200 text-xs font-bold rounded-lg border border-[#382957] transition-colors cursor-pointer shrink-0 min-h-[34px]"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Back</span>
          </button>

          <div className="h-4 w-[1px] bg-slate-700 mx-0.5 hidden sm:block" />

          <h2 className="text-xs sm:text-sm font-black text-white tracking-wide uppercase truncate max-w-[125px] sm:max-w-xs md:max-w-sm">
            {game.title}
          </h2>
          <span className="text-[11px] font-semibold text-purple-300 bg-purple-950/60 border border-purple-800/40 px-2 py-0.5 rounded uppercase hidden lg:inline">
            {game.sourceName || game.genre}
          </span>
        </div>

        {/* Center Mode Switch / Badge */}
        {hasRawHtml ? (
          <div className="hidden xl:flex items-center gap-1.5 px-3 py-1 bg-emerald-950/70 rounded-xl border border-emerald-500/50 text-emerald-300 text-xs font-bold shadow-sm">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Local HTML</span>
          </div>
        ) : isLocalFile ? (
          <div className="hidden xl:flex items-center gap-1.5 px-3 py-1 bg-emerald-950/60 rounded-xl border border-emerald-600/50 text-emerald-300 text-xs font-bold shadow-sm">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Local Game</span>
          </div>
        ) : isCatalogProxyOnly ? (
          <div className="hidden xl:flex items-center gap-1.5 px-3 py-1 bg-purple-950/70 rounded-xl border border-purple-500/40 text-purple-200 text-xs font-bold shadow-sm">
            <ShieldCheck className="w-3.5 h-3.5 text-purple-300" />
            <span>Amethyst Proxy</span>
          </div>
        ) : (
          <div className="flex items-center gap-1 bg-[#1b1429] p-1 rounded-xl border border-[#34274f]">
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                setUseProxy(true);
                setKey((k) => k + 1);
              }}
              className={`px-2 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
                useProxy
                  ? 'bg-[#8b5cf6] text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Amethyst Proxy tunnels games when direct loading is blocked"
            >
              <Zap className="w-3 h-3 text-amber-300" />
              <span>Proxy</span>
            </button>

            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                setUseProxy(false);
                setKey((k) => k + 1);
              }}
              className={`px-2 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                !useProxy
                  ? 'bg-[#31254a] text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Direct site iframe embed"
            >
              Direct
            </button>
          </div>
        )}

        {/* Quick Controls Cluster */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Mute Game (best-effort for same-origin frames) */}
          <button
            type="button"
            onClick={handleToggleGameMute}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer min-h-[34px] min-w-[34px] flex items-center justify-center ${
              isGameMuted
                ? 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                : 'bg-[#221938] hover:bg-[#2d2148] border-[#382957] text-slate-200'
            }`}
            title={isGameMuted ? 'Unmute game audio (same-origin games)' : 'Mute game audio (same-origin games)'}
          >
            {isGameMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          {/* Pause Overlay Toggle (Shift+P so P stays Panic) */}
          <button
            type="button"
            onClick={() => {
              sounds.playSelect();
              setIsPaused((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer min-h-[34px] ${
              isPaused
                ? 'bg-purple-600 border-purple-400 text-white'
                : 'bg-[#221938] hover:bg-[#2d2148] border-[#382957] text-slate-200'
            }`}
            title="Pause / Dim Game Overlay (Shift+P)"
          >
            {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
            <span className="hidden md:inline">{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          {/* Save Progress (Account Cloud Sync) */}
          <button
            type="button"
            onClick={() => {
              if (!userProfile || userProfile.isGuest) {
                sounds.playBack();
                setMuteNote('Sign in to save game progress to your account.');
                return;
              }
              sounds.playSelect();
              setFrameSameOrigin(isIframeSameOrigin(iframeRef.current));
              setProgressFeedback(null);
              setProgressPanelOpen((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer min-h-[34px] ${
              progressPanelOpen
                ? 'bg-emerald-600 border-emerald-400 text-white'
                : 'bg-[#221938] hover:bg-[#2d2148] border-[#382957] text-slate-200'
            }`}
            title={
              userProfile && !userProfile.isGuest
                ? 'Save game progress to your account'
                : 'Sign in to save game progress'
            }
          >
            <Save className="w-3.5 h-3.5 text-emerald-300" />
            <span className="hidden md:inline">Save</span>
          </button>

          {/* Reload Frame */}
          <button
            type="button"
            onClick={() => {
              sounds.playMove();
              setIsPaused(false);
              setKey((k) => k + 1);
            }}
            className="p-1.5 bg-[#221938] hover:bg-[#2d2148] text-slate-200 rounded-lg border border-[#382957] transition-colors cursor-pointer min-h-[34px] min-w-[34px] flex items-center justify-center"
            title="Reload Game"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          {/* Go Live / Stream Game */}
          {onStartStream && (
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                onStartStream(game);
              }}
              className="px-2.5 py-1.5 bg-red-600/20 hover:bg-red-600/30 text-red-400 hover:text-red-300 text-xs font-bold rounded-lg border border-red-500/50 transition-colors cursor-pointer hidden md:flex items-center gap-1.5 min-h-[34px]"
              title="Stream this game to friends or public"
            >
              <Radio className="w-3.5 h-3.5 animate-pulse text-red-500" />
              <span className="hidden lg:inline">Stream</span>
            </button>
          )}

          {/* Cloaked Tab (about:blank) */}
          <button
            type="button"
            onClick={openCloakedWindow}
            className="px-2.5 py-1.5 bg-[#221938] hover:bg-emerald-950 hover:text-emerald-400 text-slate-200 text-xs font-bold rounded-lg border border-[#382957] transition-colors cursor-pointer hidden lg:flex items-center gap-1.5 min-h-[34px]"
            title="Launch in stealth about:blank window"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Cloaked Tab</span>
          </button>

          {/* Panic / Stealth Key */}
          <button
            type="button"
            onClick={onTriggerStealth}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-red-950/50 hover:bg-red-900 border border-red-700/50 text-red-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer min-h-[34px]"
            title="Panic Disguise (P or ~)"
          >
            <EyeOff className="w-3.5 h-3.5 text-red-400" />
            <span className="hidden md:inline">Panic</span>
          </button>

          {/* Fullscreen */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 bg-[#221938] hover:bg-[#2d2148] text-slate-200 rounded-lg border border-[#382957] transition-colors cursor-pointer min-h-[34px] min-w-[34px] flex items-center justify-center"
            title="Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Troubleshooter Banner */}
      {showTroubleshooter && (
        <div className="bg-amber-950/70 border-b border-amber-600/50 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200 z-10">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              If this site refuses to connect, switch to <strong>Proxy</strong> mode or open in a <strong>Cloaked Tab</strong>.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setUseProxy(true);
                setKey((k) => k + 1);
                setShowTroubleshooter(false);
              }}
              className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-black font-bold rounded cursor-pointer"
            >
              Use Proxy
            </button>
            <button
              type="button"
              onClick={openCloakedWindow}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded cursor-pointer"
            >
              Cloaked Tab
            </button>
          </div>
        </div>
      )}

      {/* Account Game Progress Panel */}
      {progressPanelOpen && userProfile && !userProfile.isGuest && (
        <div className="bg-[#140e24] border-b border-emerald-500/40 px-4 sm:px-6 py-3 z-20 text-xs text-white shadow-xl">
          <div className="max-w-4xl mx-auto space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Save className="w-4 h-4 text-emerald-400" />
                <span className="font-bold uppercase tracking-wider text-emerald-300">
                  Account Game Progress
                </span>
                <span className="text-[11px] text-slate-400">
                  {savedRecord
                    ? `· Played ${savedRecord.playedCount}× · Last saved ${new Date(savedRecord.updatedAt).toLocaleString()}`
                    : '· Not saved yet'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setProgressPanelOpen(false)}
                className="p-1 rounded-lg bg-[#221938] text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close progress panel"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                maxLength={80}
                value={progressLabel}
                onChange={(e) => setProgressLabel(e.target.value)}
                placeholder="Checkpoint (e.g. Level 7, 420 pts)"
                className="bg-[#0d0917] border border-[#382957] focus:border-emerald-400 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none"
              />
              <input
                type="text"
                maxLength={1000}
                value={progressNote}
                onChange={(e) => setProgressNote(e.target.value)}
                placeholder="Optional note or save code..."
                className="sm:col-span-2 bg-[#0d0917] border border-[#382957] focus:border-emerald-400 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                {frameSameOrigin
                  ? 'Browser save data can be captured & restored automatically for this game.'
                  : 'External game: checkpoints, notes & play counts save to your account (browser save files are isolated by the game site).'}
              </span>

              <div className="flex items-center gap-2">
                {savedRecord?.saveData && savedRecord.saveData !== '{}' && frameSameOrigin && (
                  <button
                    type="button"
                    onClick={handleRestoreBrowserSave}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#221938] hover:bg-[#312452] border border-purple-500/40 text-purple-200 font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restore Save</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingProgress}
                  onClick={handleSaveProgress}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold cursor-pointer"
                >
                  {isSavingProgress ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{isSavingProgress ? 'Saving...' : 'Save Now'}</span>
                </button>
              </div>
            </div>

            {progressFeedback && (
              <p
                className={`text-[11px] font-semibold flex items-center gap-1 ${
                  progressFeedback.type === 'ok' ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {progressFeedback.type === 'ok' && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span>{progressFeedback.text}</span>
              </p>
            )}
          </div>
        </div>
      )}

      {/* Sandboxed Game Container */}
      <div className="relative flex-1 w-full h-full bg-black overflow-hidden flex flex-col">
        {/* Fast Loading Splash */}
        {isLoading && !(game.launchMode === 'popout' && !isLocalFile) && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#090d16] text-white p-6 select-none transition-opacity duration-300">
            <div className="relative mb-4">
              <div className="w-14 h-14 rounded-2xl bg-purple-950/10 border border-purple-500/30 flex items-center justify-center animate-pulse">
                <Loader2 className="w-7 h-7 text-purple-300 animate-spin" />
              </div>
            </div>
            <h3 className="text-base font-black uppercase tracking-wider text-white mb-1">
              Loading {game.title}...
            </h3>
            <p className="text-xs text-slate-400 max-w-xs text-center mb-4">
              {hasRawHtml
                ? 'Mounting local HTML environment with zero latency.'
                : useProxy
                  ? 'Establishing high-speed proxy tunnel & caching static assets.'
                  : 'Establishing direct embed connection.'}
            </p>

            {useProxy && !isLocalFile && !isCatalogProxyOnly && (
              <button
                type="button"
                onClick={() => {
                  sounds.playSelect();
                  setUseProxy(false);
                  setKey((k) => k + 1);
                }}
                className="text-xs px-3 py-1.5 bg-[#1f1630] hover:bg-[#2b1f42] border border-purple-700/60 text-purple-200 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Switch to Direct Mode</span>
              </button>
            )}
          </div>
        )}

        {game.launchMode === 'popout' && !isLocalFile ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#130f20] to-[#0b0812]">
            {game.thumbnail && (
              <img
                src={game.thumbnail}
                alt={game.title}
                className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl object-cover border border-purple-500/40 shadow-2xl mb-5"
              />
            )}
            <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight mb-2">
              {game.title}
            </h2>
            {game.description && (
              <p className="text-xs sm:text-sm text-slate-300 max-w-md mb-5 leading-relaxed">
                {game.description}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-3">
              <a
                href={game.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => sounds.playLaunch()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#8b5cf6] hover:bg-violet-500 text-white text-sm font-bold shadow-lg shadow-violet-900/40 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Launch in New Tab</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-3 rounded-xl bg-[#1e1730] hover:bg-[#2a2042] border border-purple-700/50 text-slate-200 text-sm font-semibold transition-colors cursor-pointer"
              >
                Back to Library
              </button>
            </div>
            <p className="mt-4 text-[11px] text-slate-400">
              This host does not allow embedding inside another page, so it opens directly in its own browser tab.
            </p>
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            key={`${key}-${useProxy ? 'proxy' : 'direct'}`}
            src={currentIframeSrc}
            title={game.title}
            className={`w-full h-full border-0 flex-1 transition-[filter] duration-200 ${
              isPaused ? 'blur-md brightness-50 pointer-events-none' : ''
            }`}
            // @ts-ignore: loading attribute on iframe is supported in modern browsers
            loading="eager"
            onLoad={() => {
              setIsLoading(false);
              setFrameSameOrigin(isIframeSameOrigin(iframeRef.current));
              if (isGameMuted) applyIframeMute(true);
            }}
            sandbox={
              isLocalFile
                ? undefined
                : 'allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock allow-downloads allow-modals'
            }
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; gamepad; focus-without-user-activation; cross-origin-isolated"
            allowFullScreen
          />
        )}

        {/* Pause Overlay (Shift+P) */}
        {isPaused && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/55 backdrop-blur-sm p-6 text-center">
            <div className="w-14 h-14 rounded-2xl bg-purple-600/25 border border-purple-400/50 flex items-center justify-center mb-4">
              <Pause className="w-7 h-7 text-purple-200" />
            </div>
            <h3 className="text-xl font-black text-white uppercase tracking-wider mb-1">
              Game Paused
            </h3>
            <p className="text-xs text-slate-300 mb-5 max-w-xs">
              Press <strong className="text-purple-300">Shift+P</strong> or tap Resume to jump back in. (Press <strong className="text-red-300">P</strong> anytime for Panic.)
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  sounds.playSelect();
                  setIsPaused(false);
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Resume</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  sounds.playBack();
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#1f1733] hover:bg-[#2c2147] border border-[#3e2f63] text-slate-200 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Games</span>
              </button>
            </div>
          </div>
        )}

        {/* Brief mute status toast */}
        {muteNote && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-lg bg-[#1c152e]/95 border border-purple-500/40 text-xs font-semibold text-slate-100 shadow-xl pointer-events-none max-w-[90vw] text-center">
            {muteNote}
          </div>
        )}

        {/* Floating Mini Music Control inside Game Runner */}
        {currentTrack && onToggleMusicPlay && (
          <div className="absolute bottom-2 left-3 z-20 flex items-center gap-2 max-w-[230px] sm:max-w-[280px] bg-[#120d1f]/90 backdrop-blur-md border border-[#3a2a5c] rounded-xl px-2.5 py-1.5 shadow-xl">
            <Music2 className="w-3.5 h-3.5 text-purple-300 shrink-0" />
            <span className="text-[11px] font-semibold text-white truncate flex-1">
              {currentTrack.title}
            </span>
            <button
              type="button"
              onClick={onToggleMusicPlay}
              className="w-6 h-6 rounded-lg bg-purple-600 hover:bg-purple-500 text-white flex items-center justify-center shrink-0 cursor-pointer"
              title={isMusicPlaying ? 'Pause music' : 'Play music'}
            >
              {isMusicPlaying ? (
                <Pause className="w-3 h-3 fill-current" />
              ) : (
                <Play className="w-3 h-3 fill-current ml-0.5" />
              )}
            </button>
            {onMusicNext && (
              <button
                type="button"
                onClick={onMusicNext}
                className="w-6 h-6 rounded-lg bg-[#231938] hover:bg-[#31244f] text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                title="Next track"
              >
                <SkipForward className="w-3 h-3 fill-current" />
              </button>
            )}
          </div>
        )}

        {/* Bottom right quick troubleshoot & mode indicator */}
        <div className="absolute bottom-2 right-3 flex items-center gap-2 z-10">
          <button
            type="button"
            onClick={() => setShowTroubleshooter(!showTroubleshooter)}
            className="flex items-center gap-1.5 bg-black/85 hover:bg-[#191226] px-2.5 py-1 rounded text-[11px] text-slate-300 border border-[#34274f] shadow-md cursor-pointer transition-colors"
          >
            <AlertCircle className="w-3 h-3 text-purple-300" />
            <span className="hidden sm:inline">Refused to connect?</span>
            <span className="sm:hidden">Help</span>
          </button>

          <div className="hidden sm:flex items-center gap-1.5 bg-black/80 px-2.5 py-1 rounded text-[11px] text-slate-400 border border-[#2c2142] pointer-events-none">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            <span>
              {hasRawHtml ? 'Local HTML' : useProxy || isCatalogProxyOnly ? 'Amethyst Proxy' : 'Direct Embed'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
