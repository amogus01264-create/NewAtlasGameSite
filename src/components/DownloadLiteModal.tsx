import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Download,
  Search,
  Check,
  Loader2,
  Gamepad2,
  WifiOff,
  Globe,
  Music2,
  Heart,
  Star,
  Bookmark,
} from 'lucide-react';
import { CustomGame, MusicTrack } from '../types';
import { sounds } from '../services/soundEffects';
import {
  fetchDiscoverTracks,
  formatDuration,
  searchMusicTracks,
} from '../services/musicService';
import {
  LITE_ICON_PRESETS,
  getFavoriteGamesList,
  loadLitePreset,
  saveLitePreset,
} from '../services/qolService';

interface DownloadLiteModalProps {
  isOpen: boolean;
  onClose: () => void;
  allGames: CustomGame[];
  likedTracks?: MusicTrack[];
}

const MAX_SELECTED_GAMES = 12;
const MAX_SELECTED_TRACKS = 12;

const SOURCE_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'gnmath', label: 'GN-Math' },
  { id: 'truffled', label: 'Truffled' },
  { id: 'selenite', label: 'Selenite' },
  { id: '3kh0', label: '3kh0' },
  { id: 'local', label: 'My Games' },
];

export const DownloadLiteModal: React.FC<DownloadLiteModalProps> = ({
  isOpen,
  onClose,
  allGames,
  likedTracks = [],
}) => {
  const [activeTab, setActiveTab] = useState<'games' | 'music'>('games');
  const [gameView, setGameView] = useState<'all' | 'offline'>('all');

  // Standalone offline game verification state
  const [standalonePaths, setStandalonePaths] = useState<string[]>([]);
  const [scanState, setScanState] = useState<{
    loaded: boolean;
    scanning: boolean;
    scanned: number;
    total: number;
    error: string | null;
  }>({
    loaded: false,
    scanning: false,
    scanned: 0,
    total: 0,
    error: null,
  });

  // Game selection state
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Music selection state
  const [musicSearch, setMusicSearch] = useState('');
  const [discoverTracks, setDiscoverTracks] = useState<MusicTrack[]>([]);
  const [musicSearchResults, setMusicSearchResults] = useState<MusicTrack[]>([]);
  const [musicLoading, setMusicLoading] = useState(false);
  const [musicLoadedOnce, setMusicLoadedOnce] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [selectedTracks, setSelectedTracks] = useState<MusicTrack[]>([]);

  // Customization & presets
  const [customTitle, setCustomTitle] = useState('Amethyst Lite');
  const [customIcon, setCustomIcon] = useState('amethyst');
  const [hasSavedPreset, setHasSavedPreset] = useState(false);
  const [favoritesCount, setFavoritesCount] = useState(0);

  // Export state
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setHasSavedPreset(Boolean(loadLitePreset()));
    setFavoritesCount(getFavoriteGamesList().length);
  }, [isOpen]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedTrackSet = useMemo(
    () => new Set(selectedTracks.map((t) => t.id)),
    [selectedTracks]
  );

  // Fetch & poll verified self-contained games whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    let timer: number | null = null;

    const poll = async () => {
      try {
        const res = await fetch('/api/export-lite/standalone-games', {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) {
          throw new Error(`Could not check offline games (HTTP ${res.status}).`);
        }
        const data = await res.json();
        if (cancelled) return;
        const paths = Array.isArray(data?.proxyPaths)
          ? data.proxyPaths
              .map((p: unknown) => String(p || '').trim().toLowerCase())
              .filter(Boolean)
          : [];
        setStandalonePaths(paths);
        const scanning = Boolean(data?.scanning);
        setScanState({
          loaded: true,
          scanning,
          scanned: Number(data?.scanned) || 0,
          total: Number(data?.total) || 0,
          error: null,
        });
        if (scanning) {
          timer = window.setTimeout(poll, 1600);
        }
      } catch (err: any) {
        if (cancelled) return;
        setScanState((prev) => ({
          ...prev,
          loaded: true,
          scanning: false,
          error: err?.message || 'Could not scan offline games right now.',
        }));
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [isOpen]);

  const standalonePathSet = useMemo(
    () => new Set(standalonePaths),
    [standalonePaths]
  );

  const isGameOffline = (g: CustomGame) => {
    const p = String(g.proxyPath || '').trim().toLowerCase();
    return Boolean(p) && standalonePathSet.has(p);
  };

  const offlineGames = useMemo(
    () => allGames.filter((g) => isGameOffline(g)),
    [allGames, standalonePathSet]
  );

  const activeGamePool = gameView === 'offline' ? offlineGames : allGames;

  const availableSourceFilters = useMemo(() => {
    if (gameView === 'all') return SOURCE_FILTERS;
    const counts = new Map<string, number>();
    for (const g of offlineGames) {
      const src = g.source ? String(g.source) : '';
      if (src) counts.set(src, (counts.get(src) || 0) + 1);
      if (g.isPreset || src === 'custom' || src === 'preset') {
        counts.set('local', (counts.get('local') || 0) + 1);
      }
    }
    return SOURCE_FILTERS.filter((f) => f.id === 'all' || (counts.get(f.id) || 0) > 0);
  }, [gameView, offlineGames]);

  useEffect(() => {
    if (!availableSourceFilters.some((f) => f.id === sourceFilter)) {
      setSourceFilter('all');
    }
  }, [availableSourceFilters, sourceFilter]);

  const gameById = useMemo(() => {
    const map = new Map<string, CustomGame>();
    for (const g of allGames) {
      map.set(g.id, g);
    }
    return map;
  }, [allGames]);

  const selectedGames = useMemo(
    () =>
      selectedIds
        .map((id) => gameById.get(id))
        .filter((g): g is CustomGame => Boolean(g)),
    [selectedIds, gameById]
  );

  const filteredGames = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeGamePool
      .filter((g) => {
        if (sourceFilter === 'local') {
          if (!g.isPreset && g.source !== 'custom' && g.source !== 'preset') {
            return false;
          }
        } else if (sourceFilter !== 'all') {
          if (g.source !== sourceFilter) return false;
        }
        if (!q) return true;
        return (
          g.title.toLowerCase().includes(q) ||
          (g.genre || '').toLowerCase().includes(q) ||
          (g.sourceName || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 120);
  }, [activeGamePool, search, sourceFilter]);

  // Lazy-load discover tracks the first time the Music tab is opened
  useEffect(() => {
    if (!isOpen || activeTab !== 'music' || musicLoadedOnce) return;
    let cancelled = false;
    setMusicLoading(true);
    setMusicError(null);
    fetchDiscoverTracks()
      .then((tracks) => {
        if (!cancelled) {
          setDiscoverTracks(tracks.slice(0, 30));
          setMusicLoadedOnce(true);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setMusicError(err?.message || 'Could not load trending tracks right now.');
        }
      })
      .finally(() => {
        if (!cancelled) setMusicLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, musicLoadedOnce]);

  // Debounced live music search
  useEffect(() => {
    if (!isOpen || activeTab !== 'music') return;
    const q = musicSearch.trim();
    if (!q) {
      setMusicSearchResults([]);
      setMusicError(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setMusicLoading(true);
      setMusicError(null);
      searchMusicTracks(q, 'all')
        .then((tracks) => {
          if (!cancelled) setMusicSearchResults(tracks.slice(0, 30));
        })
        .catch((err: any) => {
          if (!cancelled) {
            setMusicError(err?.message || 'Search failed. Try again.');
          }
        })
        .finally(() => {
          if (!cancelled) setMusicLoading(false);
        });
    }, 360);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, activeTab, musicSearch]);

  if (!isOpen) return null;

  const toggleGame = (id: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        sounds.playBack();
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= MAX_SELECTED_GAMES) {
        setErrorMsg(`You can pick up to ${MAX_SELECTED_GAMES} games per download.`);
        return prev;
      }
      sounds.playSelect();
      return [...prev, id];
    });
  };

  const toggleTrack = (track: MusicTrack) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSelectedTracks((prev) => {
      if (prev.some((item) => item.id === track.id)) {
        sounds.playBack();
        return prev.filter((item) => item.id !== track.id);
      }
      if (prev.length >= MAX_SELECTED_TRACKS) {
        setErrorMsg(`You can pick up to ${MAX_SELECTED_TRACKS} songs per download.`);
        return prev;
      }
      sounds.playSelect();
      return [...prev, track];
    });
  };

  const clearAllSelected = () => {
    sounds.playBack();
    setSelectedIds([]);
    setSelectedTracks([]);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleLoadFavorites = () => {
    const favs = getFavoriteGamesList();
    if (favs.length === 0) {
      setErrorMsg('No favorite games yet — star games in your Library first.');
      return;
    }
    const validIds = favs
      .map((f) => f.id)
      .filter((id) => gameById.has(id))
      .slice(0, MAX_SELECTED_GAMES);
    if (validIds.length === 0) {
      setErrorMsg('Your favorited games are still loading. Try again in a moment.');
      return;
    }
    sounds.playSelect();
    setSelectedIds(validIds);
    setActiveTab('games');
    setErrorMsg(null);
    setSuccessMsg(
      `Loaded ${validIds.length} favorite ${validIds.length === 1 ? 'game' : 'games'} into your pack.`
    );
  };

  const handleLoadLastPack = () => {
    const preset = loadLitePreset();
    if (!preset) {
      setErrorMsg('No saved pack found yet — download once to save your preset.');
      return;
    }
    const validGameIds = preset.gameIds.filter((id) => gameById.has(id)).slice(0, MAX_SELECTED_GAMES);
    setSelectedIds(validGameIds);
    if (preset.tracks && preset.tracks.length > 0) {
      setSelectedTracks(preset.tracks.slice(0, MAX_SELECTED_TRACKS));
    }
    if (preset.customTitle) setCustomTitle(preset.customTitle);
    if (preset.customIcon) setCustomIcon(preset.customIcon);
    sounds.playSelect();
    setErrorMsg(null);
    setSuccessMsg(
      `Loaded last pack (${validGameIds.length} games, ${preset.tracks?.length || 0} songs).`
    );
  };

  const handleDownload = async () => {
    if ((selectedGames.length === 0 && selectedTracks.length === 0) || downloading) {
      return;
    }
    setDownloading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const payload = {
        syncOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
        customTitle: customTitle.trim().slice(0, 60) || 'Amethyst Lite',
        customIcon,
        games: selectedGames.map((g) => ({
          id: g.id,
          title: g.title,
          url: g.url,
          proxyPath: g.proxyPath,
          thumbnail: g.thumbnail,
          fallbackThumbnail: g.fallbackThumbnail,
          source: g.source,
          sourceName: g.sourceName,
          genre: g.genre,
        })),
        tracks: selectedTracks.map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          artwork: t.artwork,
          durationSec: t.durationSec,
          source: t.source,
          sourceName: t.sourceName,
          sourceUrl: t.sourceUrl,
          playbackType: t.playbackType,
          playbackId: t.playbackId,
          streamUrl: t.streamUrl,
          previewUrl: t.previewUrl,
        })),
      };

      const response = await fetch('/api/export-lite-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        let msg = `Download failed (HTTP ${response.status}).`;
        try {
          const data = await response.json();
          if (data?.error) msg = String(data.error);
        } catch {}
        throw new Error(msg);
      }

      const offlineCount = Number(response.headers.get('X-Amethyst-Embedded-Count') || 0);
      const totalGames = Number(
        response.headers.get('X-Amethyst-Total-Count') || selectedGames.length
      );
      const totalTracks = Number(
        response.headers.get('X-Amethyst-Track-Count') || selectedTracks.length
      );

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'amethyst-lite.html';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);

      saveLitePreset({
        gameIds: selectedGames.map((g) => g.id),
        trackIds: selectedTracks.map((t) => t.id),
        tracks: selectedTracks,
        customTitle: customTitle.trim().slice(0, 60) || 'Amethyst Lite',
        customIcon,
      });
      setHasSavedPreset(true);

      sounds.playSelect();
      const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
      const parts: string[] = [];
      if (totalGames > 0) {
        parts.push(
          `${totalGames} ${totalGames === 1 ? 'game' : 'games'} (${offlineCount} offline)`
        );
      }
      if (totalTracks > 0) {
        parts.push(`${totalTracks} ${totalTracks === 1 ? 'song' : 'songs'}`);
      }
      setSuccessMsg(`Downloaded amethyst-lite.html (${sizeMb} MB) · ${parts.join(', ')}.`);
    } catch (err: any) {
      sounds.playBack();
      setErrorMsg(err?.message || 'Could not build the HTML download.');
    } finally {
      setDownloading(false);
    }
  };

  const totalSelectedCount = selectedGames.length + selectedTracks.length;
  const activeSearchQuery = musicSearch.trim();
  const likedIdSet = new Set(likedTracks.map((t) => t.id));
  const discoverFiltered = activeSearchQuery
    ? musicSearchResults
    : discoverTracks.filter((t) => !likedIdSet.has(t.id));

  const renderTrackCard = (track: MusicTrack) => {
    const isSelected = selectedTrackSet.has(track.id);
    return (
      <button
        key={track.id}
        type="button"
        onClick={() => toggleTrack(track)}
        className={`relative flex items-center gap-2.5 p-2 rounded-xl border text-left transition-all cursor-pointer ${
          isSelected
            ? 'bg-purple-900/35 border-purple-400 ring-1 ring-purple-500/40'
            : 'bg-[#1b142c] border-[#2d2147] hover:border-purple-500/60 hover:bg-[#231938]'
        }`}
      >
        <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#0e0a17] border border-[#32254c] flex items-center justify-center shrink-0">
          {track.artwork ? (
            <img
              src={track.artwork}
              alt=""
              className="w-full h-full object-cover"
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          ) : (
            <Music2 className="w-4 h-4 text-purple-400" />
          )}
        </div>

        <div className="min-w-0 flex-1 pr-5">
          <div className="text-xs font-bold text-white truncate">{track.title}</div>
          <div className="text-[10px] text-slate-300/80 truncate">{track.artist}</div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-400 truncate">
            <span className="truncate">{track.sourceName || 'Music'}</span>
            {track.durationSec > 0 && (
              <>
                <span>·</span>
                <span>{formatDuration(track.durationSec)}</span>
              </>
            )}
          </div>
        </div>

        <div
          className={`absolute top-2 right-2 w-4 h-4 rounded flex items-center justify-center border ${
            isSelected
              ? 'bg-purple-500 border-purple-300 text-white'
              : 'bg-[#120d20] border-[#433266]'
          }`}
        >
          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
        </div>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md">
      <div className="relative w-full max-w-3xl max-h-[92dvh] sm:max-h-[88vh] bg-[#161024] border border-[#32254c] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 bg-[#1e1630] border-b border-[#32254c] shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-purple-900/40 border border-purple-500/40 flex items-center justify-center text-purple-300 shrink-0">
              <Download className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-white tracking-wide">
                Download Amethyst Lite HTML
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-400">
                Pick up to {MAX_SELECTED_GAMES} games and {MAX_SELECTED_TRACKS} songs — switch between All Games and Offline Games below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              sounds.playBack();
              onClose();
            }}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg bg-[#281e40] hover:bg-[#362856] transition-colors cursor-pointer shrink-0"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Games / Music Mode Switcher */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#181129] border-b border-[#2a1e42] flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                setActiveTab('games');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                activeTab === 'games'
                  ? 'bg-purple-600 border-purple-400 text-white'
                  : 'bg-[#1c152e] border-[#32254c] text-slate-300 hover:bg-[#271d40]'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              <span>
                Games {selectedGames.length}/{MAX_SELECTED_GAMES}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                setActiveTab('music');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                activeTab === 'music'
                  ? 'bg-purple-600 border-purple-400 text-white'
                  : 'bg-[#1c152e] border-[#32254c] text-slate-300 hover:bg-[#271d40]'
              }`}
            >
              <Music2 className="w-3.5 h-3.5" />
              <span>
                Music {selectedTracks.length}/{MAX_SELECTED_TRACKS}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {favoritesCount > 0 && (
              <button
                type="button"
                onClick={handleLoadFavorites}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-950/40 hover:bg-amber-900/60 border border-amber-500/40 text-amber-200 text-[11px] font-bold transition-colors cursor-pointer"
                title="Load up to 12 of your favorite games"
              >
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                <span>Export Favorites</span>
              </button>
            )}
            {hasSavedPreset && (
              <button
                type="button"
                onClick={handleLoadLastPack}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1c152e] hover:bg-[#2a2045] border border-purple-500/40 text-purple-200 text-[11px] font-bold transition-colors cursor-pointer"
                title="Load your last downloaded Lite pack"
              >
                <Bookmark className="w-3 h-3 text-purple-300" />
                <span>Load Last Pack</span>
              </button>
            )}
            {activeTab === 'games' && scanState.scanning && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-300/90 ml-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>
                  Finding offline games
                  {scanState.total > 0 ? ` (${scanState.scanned}/${scanState.total})` : '...'}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Selected Tray */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 bg-[#120c1f] border-b border-[#2a1e42] shrink-0">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-purple-300">
              Selected ({selectedGames.length} games · {selectedTracks.length} songs)
            </span>
            {totalSelectedCount > 0 && (
              <button
                type="button"
                onClick={clearAllSelected}
                className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
              >
                Clear all
              </button>
            )}
          </div>
          {totalSelectedCount === 0 ? (
            <p className="text-xs text-slate-500">
              {activeTab === 'games' ? (
                gameView === 'offline' ? (
                  <>
                    These games embed <span className="text-emerald-400 font-semibold">100% self-contained</span> inside the HTML file and need zero external sites to load assets.
                  </>
                ) : (
                  <>
                    <span className="text-emerald-400 font-semibold">Offline</span> games run self-contained inside the HTML. <span className="text-purple-300 font-semibold">Online</span> games load assets from the web when opened.
                  </>
                )
              ) : (
                <>
                  Pick songs below to include a built-in mini player. Songs stream over the internet and keep playing while a game is open.
                </>
              )}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
              {selectedGames.map((g) => {
                const offline = isGameOffline(g);
                return (
                  <button
                    key={`g:${g.id}`}
                    type="button"
                    onClick={() => toggleGame(g.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold cursor-pointer ${
                      offline
                        ? 'bg-emerald-900/35 hover:bg-emerald-800/45 border-emerald-500/45 text-emerald-100'
                        : 'bg-purple-900/40 hover:bg-purple-800/50 border-purple-500/40 text-purple-100'
                    }`}
                    title="Remove game from download"
                  >
                    {offline ? (
                      <WifiOff className="w-3 h-3 text-emerald-300 shrink-0" />
                    ) : (
                      <Globe className="w-3 h-3 text-purple-300 shrink-0" />
                    )}
                    <span className="truncate max-w-[140px]">{g.title}</span>
                    <X className="w-3 h-3 opacity-80 shrink-0" />
                  </button>
                );
              })}
              {selectedTracks.map((t) => (
                <button
                  key={`t:${t.id}`}
                  type="button"
                  onClick={() => toggleTrack(t)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-900/45 hover:bg-indigo-800/55 border border-indigo-400/45 text-xs font-semibold text-indigo-100 cursor-pointer"
                  title="Remove song from download"
                >
                  <Music2 className="w-3 h-3 text-indigo-300 shrink-0" />
                  <span className="truncate max-w-[140px]">{t.title}</span>
                  <X className="w-3 h-3 text-indigo-300 shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>

        {activeTab === 'games' ? (
          <>
            {/* All Games / Offline Games Toggle + Search & Source Filters */}
            <div className="px-4 sm:px-5 py-3 bg-[#161024] border-b border-[#2a1e42] space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    sounds.playSelect();
                    setGameView('all');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                    gameView === 'all'
                      ? 'bg-purple-600/90 border-purple-400 text-white'
                      : 'bg-[#1c152e] border-[#32254c] text-slate-300 hover:bg-[#271d40]'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>All Games ({allGames.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sounds.playSelect();
                    setGameView('offline');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                    gameView === 'offline'
                      ? 'bg-emerald-600/30 border-emerald-400 text-emerald-100'
                      : 'bg-[#1c152e] border-[#32254c] text-slate-300 hover:bg-[#271d40]'
                  }`}
                >
                  <WifiOff className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    Offline Games ({offlineGames.length}
                    {scanState.scanning ? '+' : ''})
                  </span>
                </button>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    gameView === 'offline'
                      ? 'Search offline games...'
                      : 'Search all games...'
                  }
                  className="w-full pl-9 pr-3 py-2 bg-[#0f0b18] border border-[#32254c] focus:border-purple-500 rounded-lg text-sm text-white placeholder-slate-500 outline-none"
                />
              </div>

              {availableSourceFilters.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {availableSourceFilters.map((f) => {
                    const active = sourceFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          sounds.playSelect();
                          setSourceFilter(f.id);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-purple-600 border-purple-400 text-white'
                            : 'bg-[#1c152e] border-[#32254c] text-slate-300 hover:bg-[#271d40]'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Game Picker Grid */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4">
              {gameView === 'offline' && scanState.error ? (
                <div className="text-center py-12 text-xs text-red-300">
                  {scanState.error}
                </div>
              ) : filteredGames.length === 0 ? (
                <div className="text-center py-12 space-y-2">
                  {gameView === 'offline' && (scanState.scanning || !scanState.loaded) ? (
                    <>
                      <Loader2 className="w-5 h-5 text-emerald-400 animate-spin mx-auto" />
                      <p className="text-sm text-slate-300">
                        Scanning the catalog for 100% self-contained offline games...
                      </p>
                      {scanState.total > 0 && (
                        <p className="text-xs text-slate-500">
                          Checked {scanState.scanned} of {scanState.total} games
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-slate-400">
                      {gameView === 'offline'
                        ? search.trim()
                          ? 'No matching offline games found.'
                          : 'No self-contained offline games found yet.'
                        : 'No matching games found.'}
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {filteredGames.map((game) => {
                    const isSelected = selectedSet.has(game.id);
                    const offline = isGameOffline(game);
                    return (
                      <button
                        key={game.id}
                        type="button"
                        onClick={() => toggleGame(game.id)}
                        className={`relative flex items-center gap-2.5 p-2 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? offline
                              ? 'bg-emerald-900/30 border-emerald-400 ring-1 ring-emerald-500/35'
                              : 'bg-purple-900/35 border-purple-400 ring-1 ring-purple-500/40'
                            : 'bg-[#1b142c] border-[#2d2147] hover:border-purple-500/60 hover:bg-[#231938]'
                        }`}
                      >
                        <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#0e0a17] border border-[#32254c] flex items-center justify-center shrink-0">
                          {game.thumbnail ? (
                            <img
                              src={game.thumbnail}
                              alt=""
                              className="w-full h-full object-cover"
                              loading="lazy"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          ) : (
                            <Gamepad2 className="w-4 h-4 text-purple-400" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 pr-5">
                          <div className="text-xs font-bold text-white truncate">{game.title}</div>
                          <div
                            className={`flex items-center gap-1 mt-0.5 text-[10px] truncate ${
                              offline ? 'text-emerald-300/90' : 'text-slate-400'
                            }`}
                          >
                            {offline ? (
                              <WifiOff className="w-3 h-3 text-emerald-400 shrink-0" />
                            ) : (
                              <Globe className="w-3 h-3 text-purple-300 shrink-0" />
                            )}
                            <span className="truncate">
                              {offline ? 'Offline' : 'Online'} · {game.sourceName || 'Amethyst'}
                            </span>
                          </div>
                        </div>

                        <div
                          className={`absolute top-2 right-2 w-4 h-4 rounded flex items-center justify-center border ${
                            isSelected
                              ? offline
                                ? 'bg-emerald-500 border-emerald-300 text-white'
                                : 'bg-purple-500 border-purple-300 text-white'
                              : 'bg-[#120d20] border-[#433266]'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Music Search */}
            <div className="px-4 sm:px-5 py-3 bg-[#161024] border-b border-[#2a1e42] space-y-2 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={musicSearch}
                  onChange={(e) => setMusicSearch(e.target.value)}
                  placeholder="Search songs or artists to include..."
                  className="w-full pl-9 pr-9 py-2 bg-[#0f0b18] border border-[#32254c] focus:border-purple-500 rounded-lg text-sm text-white placeholder-slate-500 outline-none"
                />
                {musicSearch && (
                  <button
                    type="button"
                    onClick={() => setMusicSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Selected Spotify, Apple Music & Deezer tracks are pre-matched during export so they play right inside the downloaded HTML.
              </p>
            </div>

            {/* Music Picker List */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
              {!activeSearchQuery && likedTracks.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-pink-300">
                    <Heart className="w-3.5 h-3.5 fill-pink-400 text-pink-400" />
                    <span>Liked Songs ({likedTracks.length})</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {likedTracks.slice(0, 30).map(renderTrackCard)}
                  </div>
                </section>
              )}

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-purple-300">
                    {activeSearchQuery ? `Search Results` : 'Discover Songs'}
                  </span>
                  {musicLoading && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-purple-300">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Loading...
                    </span>
                  )}
                </div>

                {musicError ? (
                  <div className="text-center py-10 text-xs text-red-300">{musicError}</div>
                ) : discoverFiltered.length === 0 && !musicLoading ? (
                  <div className="text-center py-10 text-sm text-slate-400">
                    {activeSearchQuery
                      ? 'No matching songs found.'
                      : 'Search above to find songs to include.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {discoverFiltered.map(renderTrackCard)}
                  </div>
                )}
              </section>
            </div>
          </>
        )}

        {/* Custom Tab Title & Icon Picker */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#140e22] border-t border-[#2a1e42] flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <label
              htmlFor="liteCustomTitle"
              className="text-[11px] font-bold uppercase tracking-wider text-slate-400 whitespace-nowrap"
            >
              Tab Title
            </label>
            <input
              id="liteCustomTitle"
              type="text"
              maxLength={60}
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Amethyst Lite"
              className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#0f0b18] border border-[#32254c] focus:border-purple-400 rounded-lg text-xs text-white placeholder-slate-500 outline-none"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-0.5">
              Icon
            </span>
            {LITE_ICON_PRESETS.map((preset) => {
              const active = customIcon === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    sounds.playSelect();
                    setCustomIcon(preset.id);
                  }}
                  title={`Use ${preset.label} icon`}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-purple-600/35 border-purple-400 text-white'
                      : 'bg-[#1b142c] border-[#32254c] text-slate-300 hover:bg-[#271d40]'
                  }`}
                >
                  <img src={preset.iconUrl} alt="" className="w-3.5 h-3.5 object-contain" />
                  <span className="hidden md:inline">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#1e1630] border-t border-[#32254c] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 text-xs">
            {errorMsg ? (
              <span className="text-red-300 font-semibold">{errorMsg}</span>
            ) : successMsg ? (
              <span className="text-emerald-300 font-semibold">{successMsg}</span>
            ) : (
              <span className="text-slate-400">
                Strips streams, friends, accounts & extra UI — keeps just the Amethyst logo, theme, and your selected games & songs.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0 justify-end">
            <button
              type="button"
              onClick={() => {
                sounds.playBack();
                onClose();
              }}
              className="px-3 py-2 rounded-lg bg-[#281e40] hover:bg-[#362856] text-xs font-bold text-slate-200 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={totalSelectedCount === 0 || downloading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:bg-purple-900/40 disabled:text-slate-400 disabled:cursor-not-allowed text-xs font-bold text-white transition-colors cursor-pointer"
            >
              {downloading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Building HTML...</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>Download HTML</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
