import React, { useEffect, useMemo, useState } from 'react';
import {
  CatalogSourceId,
  CatalogSourceSummary,
  CustomGame,
  UnifiedCatalogItem,
} from '../types';
import {
  buildDeduplicatedAllGames,
  getGamesForSource,
} from '../services/catalogService';
import {
  Plus,
  Play,
  Trash2,
  Search,
  RefreshCw,
  Loader2,
  AlertTriangle,
  AlertCircle,
  X,
  Gamepad2,
  Star,
  EyeOff,
  Eye,
  MoreVertical,
  ExternalLink,
  FolderPlus,
  Folder,
  Shuffle,
  Clock,
} from 'lucide-react';
import { sounds } from '../services/soundEffects';
import { isGamePreset } from '../App';
import {
  GameCollection,
  RecentGameEntry,
  loadFavoriteGamesMap,
  saveFavoriteGamesMap,
  loadHiddenGamesMap,
  saveHiddenGamesMap,
  loadGameCollections,
  saveGameCollections,
  loadRecentGames,
  LIBRARY_UPDATED_EVENT,
} from '../services/qolService';

type SourceTab = 'all' | 'amethyst' | CatalogSourceId | 'favorites' | 'hidden' | `folder:${string}`;

function openGameInAboutBlank(game: CustomGame): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const win = window.open('about:blank', '_blank');
    if (!win) return false;

    const doc = win.document;
    doc.open();
    doc.write('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>New Tab</title></head><body></body></html>');
    doc.close();

    doc.documentElement.style.cssText = 'margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0b0912;';
    doc.body.style.cssText = 'margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0b0912;';

    const iframe = doc.createElement('iframe');
    iframe.style.cssText = 'border:0;width:100%;height:100%;display:block;';
    iframe.allowFullscreen = true;
    iframe.setAttribute('allow', 'autoplay; fullscreen; gamepad; clipboard-read; clipboard-write');
    iframe.setAttribute('referrerpolicy', 'no-referrer');

    if (game.htmlContent) {
      iframe.setAttribute('sandbox', 'allow-scripts allow-forms allow-pointer-lock allow-modals allow-downloads');
      iframe.srcdoc = game.htmlContent;
    } else {
      const preferred =
        game.launchMode === 'proxy' && game.proxyPath ? game.proxyPath : game.url;
      const parsed = new URL(preferred, window.location.origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        win.close();
        return false;
      }
      iframe.src = parsed.toString();
    }

    doc.body.appendChild(iframe);
    return true;
  } catch {
    return false;
  }
}

interface GamesScreenProps {
  games: CustomGame[];
  catalogItems: UnifiedCatalogItem[];
  catalogSources: CatalogSourceSummary[];
  catalogLoading: boolean;
  catalogError: string | null;
  onRefreshCatalogs: () => void;
  onPlayGame: (game: CustomGame) => void;
  onOpenAddGame: () => void;
  onDeleteGame: (id: string) => void;
  onClearCustomGames?: () => void;
  recentGames?: RecentGameEntry[];
  onSurpriseMe?: () => void;
  libraryVersion?: number;
}

const PAGE_SIZE = 60;
const GENRES = [
  'All',
  'Action',
  'Adventure',
  'Arcade',
  'Puzzle',
  'Roguelike',
  'Sports',
  'Strategy',
  'Retro',
];

const GameCoverImage: React.FC<{
  src: string;
  fallbackSrc?: string;
  title: string;
}> = ({ src, fallbackSrc, title }) => {
  const [currentSrc, setCurrentSrc] = useState<string>(src || fallbackSrc || '');
  const [failed, setFailed] = useState<boolean>(!src && !fallbackSrc);
  const [triedFallback, setTriedFallback] = useState<boolean>(false);

  if (failed || !currentSrc) {
    const initial = (title.trim()[0] || '?').toUpperCase();
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#23193b] via-[#171127] to-[#0f0b1a] flex flex-col items-center justify-center p-3 text-center">
        <span className="text-3xl font-black text-purple-300/80 mb-1">
          {initial}
        </span>
        <Gamepad2 className="w-4 h-4 text-purple-400/50" />
      </div>
    );
  }

  return (
    <img
      src={currentSrc}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!triedFallback && fallbackSrc && fallbackSrc !== currentSrc) {
          setTriedFallback(true);
          setCurrentSrc(fallbackSrc);
        } else {
          setFailed(true);
        }
      }}
      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
    />
  );
};

export const GamesScreen: React.FC<GamesScreenProps> = ({
  games,
  catalogItems,
  catalogSources,
  catalogLoading,
  catalogError,
  onRefreshCatalogs,
  onPlayGame,
  onOpenAddGame,
  onDeleteGame,
  onClearCustomGames,
  recentGames: propRecentGames,
  onSurpriseMe,
  libraryVersion = 0,
}) => {
  const [activeSourceTab, setActiveSourceTab] = useState<SourceTab>('all');
  const [search, setSearch] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const [favoriteMap, setFavoriteMap] = useState<Record<string, CustomGame>>(() =>
    loadFavoriteGamesMap()
  );
  const [hiddenMap, setHiddenMap] = useState<Record<string, CustomGame>>(() =>
    loadHiddenGamesMap()
  );
  const [collections, setCollections] = useState<GameCollection[]>(() =>
    loadGameCollections()
  );
  const [localRecent, setLocalRecent] = useState<RecentGameEntry[]>(() =>
    loadRecentGames()
  );
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [contextMenu, setContextMenu] = useState<{
    game: CustomGame;
    x: number;
    y: number;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      setFavoriteMap(loadFavoriteGamesMap());
      setHiddenMap(loadHiddenGamesMap());
      setCollections(loadGameCollections());
      setLocalRecent(loadRecentGames());
    };
    sync();
    window.addEventListener(LIBRARY_UPDATED_EVENT, sync);
    return () => window.removeEventListener(LIBRARY_UPDATED_EVENT, sync);
  }, [libraryVersion]);

  const showToast = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const toggleFavorite = (game: CustomGame) => {
    setFavoriteMap((prev) => {
      const next = { ...prev };
      if (next[game.id]) {
        delete next[game.id];
        showToast(`Removed "${game.title}" from Favorites`);
      } else {
        next[game.id] = { ...game, favorite: true };
        showToast(`Added "${game.title}" to Favorites`);
      }
      saveFavoriteGamesMap(next);
      return next;
    });
  };

  const toggleHidden = (game: CustomGame) => {
    setHiddenMap((prev) => {
      const next = { ...prev };
      if (next[game.id]) {
        delete next[game.id];
        showToast(`Unhid "${game.title}"`);
        if (Object.keys(next).length === 0 && activeSourceTab === 'hidden') {
          setActiveSourceTab('all');
        }
      } else {
        next[game.id] = game;
        showToast(`Hidden "${game.title}" — see the Hidden tab`);
      }
      saveHiddenGamesMap(next);
      return next;
    });
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim().slice(0, 32);
    if (!name) return;
    const id = `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const next: GameCollection[] = [...collections, { id, name, games: [] }];
    setCollections(next);
    saveGameCollections(next);
    setNewFolderName('');
    setNewFolderOpen(false);
    setActiveSourceTab(`folder:${id}`);
    sounds.playSelect();
    showToast(`Created folder "${name}"`);
  };

  const handleDeleteFolder = (folderId: string) => {
    const target = collections.find((c) => c.id === folderId);
    const next = collections.filter((c) => c.id !== folderId);
    setCollections(next);
    saveGameCollections(next);
    if (activeSourceTab === `folder:${folderId}`) {
      setActiveSourceTab('all');
    }
    sounds.playBack();
    if (target) showToast(`Deleted folder "${target.name}"`);
  };

  const toggleGameInFolder = (folderId: string, game: CustomGame) => {
    const next = collections.map((col) => {
      if (col.id !== folderId) return col;
      const exists = col.games.some((g) => g.id === game.id);
      if (exists) {
        showToast(`Removed "${game.title}" from ${col.name}`);
        return { ...col, games: col.games.filter((g) => g.id !== game.id) };
      }
      showToast(`Added "${game.title}" to ${col.name}`);
      return { ...col, games: [...col.games, game] };
    });
    setCollections(next);
    saveGameCollections(next);
  };

  const customGamesCount = useMemo(
    () => games.filter((g) => !isGamePreset(g)).length,
    [games]
  );

  const visibleNotHidden = useMemo(
    () => (list: CustomGame[]) => list.filter((g) => !hiddenMap[g.id]),
    [hiddenMap]
  );

  // Build deduplicated All Games list (single best copy per unique game)
  const allGamesList = useMemo(
    () => visibleNotHidden(buildDeduplicatedAllGames(games, catalogItems)),
    [games, catalogItems, visibleNotHidden]
  );

  const amethystList = useMemo(
    () =>
      visibleNotHidden(
        games.filter(
          (g) => g.source === 'preset' || g.sourceName === 'Amethyst' || (g.isPreset && !g.source)
        )
      ).sort((a, b) => {
        if (Boolean(a.popular) !== Boolean(b.popular)) return a.popular ? -1 : 1;
        return a.title.localeCompare(b.title);
      }),
    [games, visibleNotHidden]
  );

  const truffledList = useMemo(
    () => visibleNotHidden(getGamesForSource('truffled', catalogItems)),
    [catalogItems, visibleNotHidden]
  );
  const gnmathList = useMemo(
    () => visibleNotHidden(getGamesForSource('gnmath', catalogItems)),
    [catalogItems, visibleNotHidden]
  );
  const seleniteList = useMemo(
    () => visibleNotHidden(getGamesForSource('selenite', catalogItems)),
    [catalogItems, visibleNotHidden]
  );
  const threekh0List = useMemo(
    () => visibleNotHidden(getGamesForSource('3kh0', catalogItems)),
    [catalogItems, visibleNotHidden]
  );

  const favoritesList = useMemo(
    () =>
      Object.values(favoriteMap)
        .filter((g) => !hiddenMap[g.id])
        .sort((a, b) => a.title.localeCompare(b.title)),
    [favoriteMap, hiddenMap]
  );

  const hiddenList = useMemo(
    () => Object.values(hiddenMap).sort((a, b) => a.title.localeCompare(b.title)),
    [hiddenMap]
  );

  const activeRecentGames = useMemo(
    () =>
      (propRecentGames && propRecentGames.length > 0 ? propRecentGames : localRecent)
        .filter((entry) => !hiddenMap[entry.game.id])
        .slice(0, 6),
    [propRecentGames, localRecent, hiddenMap]
  );

  const sourceTabs: { id: SourceTab; label: string; count: number; folderId?: string }[] = [
    { id: 'all', label: 'All Games', count: allGamesList.length },
    { id: 'amethyst', label: 'Amethyst', count: amethystList.length },
    { id: 'truffled', label: 'Truffled', count: truffledList.length },
    { id: 'gnmath', label: 'GN-Math', count: gnmathList.length },
    { id: 'selenite', label: 'Selenite', count: seleniteList.length },
    { id: '3kh0', label: '3kh0', count: threekh0List.length },
    { id: 'favorites', label: 'Favorites', count: favoritesList.length },
    ...collections.map((col) => ({
      id: `folder:${col.id}` as SourceTab,
      label: col.name,
      count: col.games.filter((g) => !hiddenMap[g.id]).length,
      folderId: col.id,
    })),
    ...(hiddenList.length > 0
      ? [{ id: 'hidden' as SourceTab, label: 'Hidden', count: hiddenList.length }]
      : []),
  ];

  const activePool = useMemo(() => {
    if (activeSourceTab.startsWith('folder:')) {
      const folderId = activeSourceTab.slice('folder:'.length);
      const col = collections.find((c) => c.id === folderId);
      return col ? col.games.filter((g) => !hiddenMap[g.id]) : [];
    }
    switch (activeSourceTab) {
      case 'amethyst':
        return amethystList;
      case 'truffled':
        return truffledList;
      case 'gnmath':
        return gnmathList;
      case 'selenite':
        return seleniteList;
      case '3kh0':
        return threekh0List;
      case 'favorites':
        return favoritesList;
      case 'hidden':
        return hiddenList;
      case 'all':
      default:
        return allGamesList;
    }
  }, [
    activeSourceTab,
    collections,
    hiddenMap,
    allGamesList,
    amethystList,
    truffledList,
    gnmathList,
    seleniteList,
    threekh0List,
    favoritesList,
    hiddenList,
  ]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activePool.filter((g) => {
      const matchesGenre = selectedGenre === 'All' || g.genre === selectedGenre;
      if (!matchesGenre) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        (g.originalTitle || '').toLowerCase().includes(q) ||
        (g.sourceName || '').toLowerCase().includes(q) ||
        g.genre.toLowerCase().includes(q)
      );
    });
  }, [activePool, search, selectedGenre]);

  const visibleGames = filtered.slice(0, visibleCount);
  const hasMore = visibleCount < filtered.length;

  const isLocalUserCustom = (g: CustomGame) =>
    !isGamePreset(g) &&
    (g.source === 'custom' || !g.source) &&
    games.some((lg) => lg.id === g.id);

  const handleTabChange = (tab: SourceTab) => {
    sounds.playSelect();
    setActiveSourceTab(tab);
    setVisibleCount(PAGE_SIZE);
  };

  const unreachableSources = catalogSources.filter((s) => !s.ok);

  return (
    <div className="relative z-10 w-full px-3 sm:px-6 lg:px-8 py-3 sm:py-4 select-none max-w-[1440px] mx-auto">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Game Library
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 tabular-nums mt-0.5">
            {allGamesList.length.toLocaleString()} unique games across Amethyst, Truffled, GN-Math, Selenite, and 3kh0
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSurpriseMe && (
            <button
              type="button"
              onClick={() => {
                sounds.playLaunch();
                onSurpriseMe();
              }}
              className="flex items-center gap-1.5 px-3.5 py-2.5 bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-600/50 text-emerald-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Launch a random game"
            >
              <Shuffle className="w-3.5 h-3.5 text-emerald-300" />
              <span>Surprise Me</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              sounds.playSelect();
              setNewFolderOpen((o) => !o);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-[#1a1428] hover:bg-[#251c38] border border-[#34274f] text-slate-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Create a custom folder"
          >
            <FolderPlus className="w-3.5 h-3.5 text-purple-300" />
            <span>+ Folder</span>
          </button>

          <button
            type="button"
            onClick={() => {
              sounds.playSelect();
              onRefreshCatalogs();
            }}
            disabled={catalogLoading}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-[#1a1428] hover:bg-[#251c38] border border-[#34274f] text-slate-200 text-xs font-semibold rounded-xl transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            title="Refresh live game catalogs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${catalogLoading ? 'animate-spin text-purple-300' : 'text-purple-300'}`} />
            <span>{catalogLoading ? 'Syncing...' : 'Refresh'}</span>
          </button>

          {customGamesCount > 0 && onClearCustomGames && (
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                setShowClearConfirm(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2.5 bg-amber-950/40 hover:bg-amber-900/60 border border-amber-700/50 text-amber-300 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Custom ({customGamesCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              sounds.playSelect();
              onOpenAddGame();
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#8b5cf6] hover:bg-[#9d71ff] text-white text-xs font-bold rounded-xl shadow-lg transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Custom Game</span>
          </button>
        </div>
      </div>

      {/* Inline Create Folder Bar */}
      {newFolderOpen && (
        <form
          onSubmit={handleCreateFolder}
          className="mb-4 p-3 rounded-xl bg-[#181129] border border-purple-500/40 flex flex-wrap items-center gap-2"
        >
          <FolderPlus className="w-4 h-4 text-purple-300 shrink-0" />
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            maxLength={32}
            placeholder="Folder name (e.g. Quick Breaks, Co-op, Faves)..."
            autoFocus
            className="flex-1 min-w-[180px] bg-[#0f0b18] border border-[#32254c] focus:border-purple-400 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-xs font-bold text-white cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setNewFolderOpen(false);
              setNewFolderName('');
            }}
            className="px-3 py-1.5 rounded-lg bg-[#241b38] hover:bg-[#31254c] text-xs font-semibold text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Source Tabs (All Games, Amethyst, Truffled, GN-Math, Selenite, 3kh0, Favorites, Custom Folders, Hidden) */}
      <div className="flex items-center gap-1.5 p-1.5 mb-4 bg-[#140f20] border border-[#2c2142] rounded-xl overflow-x-auto no-scrollbar">
        {sourceTabs.map((tab) => {
          const isActive = activeSourceTab === tab.id;
          return (
            <div key={tab.id} className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                  isActive
                    ? 'bg-[#8b5cf6] text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-[#211933]'
                }`}
              >
                {tab.folderId && <Folder className="w-3 h-3 shrink-0" />}
                <span>{tab.label}</span>
                <span className={`tabular-nums text-[11px] ${isActive ? 'text-purple-100' : 'text-slate-500'}`}>
                  {tab.count.toLocaleString()}
                </span>
              </button>
              {tab.folderId && isActive && (
                <button
                  type="button"
                  onClick={() => handleDeleteFolder(tab.folderId!)}
                  className="ml-0.5 p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-950/40 cursor-pointer"
                  title={`Delete folder "${tab.label}"`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Notice if a source temporarily failed to respond */}
      {(catalogError || unreachableSources.length > 0) && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-amber-950/30 border border-amber-700/40 text-amber-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {catalogError
                ? catalogError
                : `Temporarily unable to reach: ${unreachableSources.map((s) => s.label).join(', ')}. Showing all available sources.`}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefreshCatalogs}
            className="text-amber-300 hover:text-white font-semibold underline shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Search & Genre Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between mb-6">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder={`Search ${sourceTabs.find((t) => t.id === activeSourceTab)?.label || 'games'}...`}
            className="w-full bg-[#161124] text-white text-xs pl-10 pr-8 py-2.5 rounded-xl border border-[#2f2447] focus:outline-none focus:border-[#a855f7]"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setVisibleCount(PAGE_SIZE);
              }}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar w-full sm:w-auto">
          {GENRES.map((genre) => (
            <button
              key={genre}
              type="button"
              onClick={() => {
                sounds.playSelect();
                setSelectedGenre(genre);
                setVisibleCount(PAGE_SIZE);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors shrink-0 whitespace-nowrap cursor-pointer ${
                selectedGenre === genre
                  ? 'bg-[#2c2046] text-purple-200 border border-[#7c3aed]/60'
                  : 'bg-[#161124] text-slate-400 border border-transparent hover:text-white hover:bg-[#201833]'
              }`}
            >
              {genre}
            </button>
          ))}
        </div>
      </div>

      {/* Compact Recently Played Quick-Resume Strip */}
      {!search && activeSourceTab === 'all' && selectedGenre === 'All' && activeRecentGames.length > 0 && (
        <section className="mb-6">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-300/90 mb-2.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Recently Played</span>
          </div>
          <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {activeRecentGames.map(({ game }) => (
              <button
                key={`recent-${game.id}`}
                type="button"
                onClick={() => {
                  sounds.playLaunch();
                  onPlayGame(game);
                }}
                className="flex items-center gap-2.5 p-2 pr-3.5 rounded-xl bg-[#161124] hover:bg-[#211836] border border-[#2f234a] hover:border-purple-400/60 transition-colors cursor-pointer shrink-0 max-w-[220px] text-left"
              >
                <div className="w-10 h-10 rounded-lg overflow-hidden bg-[#0e0a18] border border-[#32254c] shrink-0">
                  <GameCoverImage
                    src={game.thumbnail}
                    fallbackSrc={game.fallbackThumbnail}
                    title={game.title}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{game.title}</div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {game.sourceName || game.genre}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Loading Indicator for Catalog Sources */}
      {catalogLoading && catalogItems.length === 0 && activeSourceTab !== 'amethyst' && activeSourceTab !== 'favorites' && activeSourceTab !== 'hidden' && !activeSourceTab.startsWith('folder:') && (
        <div className="mb-6 p-4 rounded-xl bg-[#161124] border border-[#2f2447] flex items-center gap-3 text-xs text-slate-300">
          <Loader2 className="w-4 h-4 text-purple-400 animate-spin shrink-0" />
          <span>Loading live catalogs from Truffled, GN-Math, Selenite, and 3kh0...</span>
        </div>
      )}

      {/* Grid of Games */}
      {filtered.length === 0 ? (
        <div className="text-center py-16 bg-[#140f20]/70 rounded-2xl border border-[#2c2142]">
          <p className="text-slate-300 text-sm mb-3">
            {activeSourceTab === 'favorites' && favoritesList.length === 0
              ? 'No favorites yet. Right-click any game and select "Favorite" to add it here.'
              : activePool.length === 0 && catalogLoading
                ? 'Pulling games from connected sites...'
                : 'No games match your current search or filter.'}
          </p>
          <div className="flex items-center justify-center gap-2">
            {(search || selectedGenre !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedGenre('All');
                }}
                className="px-4 py-2 bg-[#211933] hover:bg-[#2e2347] text-slate-200 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Clear Filters
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                onOpenAddGame();
              }}
              className="px-4 py-2 bg-[#8b5cf6] hover:bg-[#9d71ff] text-white text-xs font-semibold rounded-xl transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Custom Game
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
            {visibleGames.map((game) => {
              const showDelete = isLocalUserCustom(game);
              const isFav = Boolean(favoriteMap[game.id]);
              return (
                <div
                  key={`${activeSourceTab}-${game.id}`}
                  onClick={() => {
                    sounds.playLaunch();
                    onPlayGame(game);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const menuW = 200;
                    const menuH = 176;
                    const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
                    const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
                    setContextMenu({
                      game,
                      x: Math.max(8, x),
                      y: Math.max(8, y),
                    });
                  }}
                  className="atlas-tile group relative flex flex-col rounded-xl overflow-hidden bg-[#161124] border border-[#2c2142] cursor-pointer shadow-lg"
                >
                  {/* Cover Image */}
                  <div className="relative w-full aspect-square bg-[#0e0a18] overflow-hidden">
                    <GameCoverImage
                      src={game.thumbnail}
                      fallbackSrc={game.fallbackThumbnail}
                      title={game.title}
                    />

                    {/* Subtle favorite indicator */}
                    {isFav && (
                      <div
                        className="absolute top-2 left-2 w-6 h-6 rounded-md bg-black/70 flex items-center justify-center text-amber-400 pointer-events-none"
                        title="Favorited"
                      >
                        <Star className="w-3.5 h-3.5 fill-amber-400" />
                      </div>
                    )}

                    {/* Hover Play Overlay */}
                    <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <div className="w-10 h-10 rounded-full bg-[#8b5cf6] flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-white text-white ml-0.5" />
                      </div>
                    </div>

                    {showDelete && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          sounds.playExplosion();
                          onDeleteGame(game.id);
                        }}
                        className="absolute top-2 right-10 md:right-2 p-1.5 rounded-lg bg-black/75 hover:bg-red-600 text-slate-300 hover:text-white transition-colors opacity-100 md:opacity-0 md:group-hover:opacity-100 cursor-pointer"
                        title="Delete Custom Game"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Mobile / touch-friendly menu button for Play, New Tab, Favorite, Hide */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const menuW = 200;
                        const menuH = 176;
                        const x = Math.min(rect.right - menuW, window.innerWidth - menuW - 8);
                        const y = Math.min(rect.bottom + 4, window.innerHeight - menuH - 8);
                        setContextMenu({
                          game,
                          x: Math.max(8, x),
                          y: Math.max(8, y),
                        });
                      }}
                      aria-label={`Options for ${game.title}`}
                      className="md:hidden absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/75 border border-purple-500/30 text-slate-100 flex items-center justify-center cursor-pointer active:scale-95"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Clean Unboxed Title & Metadata */}
                  <div className="p-2.5 flex flex-col gap-1 flex-1 justify-between">
                    <h3
                      className="text-xs font-semibold text-white group-hover:text-purple-300 transition-colors line-clamp-2 leading-snug"
                      title={game.title}
                    >
                      {game.title}
                    </h3>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                      <span className="truncate">{game.genre}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate text-purple-300/80">
                        {game.sourceName || (game.isPreset ? 'Amethyst' : 'Custom')}
                      </span>
                      {game.requiresOwnFiles && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate text-amber-300/90 font-medium">BYO Files</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex flex-col items-center gap-2 pt-8 pb-2">
              <button
                type="button"
                onClick={() => {
                  sounds.playSelect();
                  setVisibleCount((c) => c + PAGE_SIZE);
                }}
                className="px-6 py-2.5 bg-[#1e1630] hover:bg-[#2a1f42] border border-[#3a2b57] text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Load More ({(filtered.length - visibleCount).toLocaleString()} remaining)
              </button>
              <span className="text-[11px] text-slate-500 tabular-nums">
                Showing {visibleGames.length.toLocaleString()} of {filtered.length.toLocaleString()} games
              </span>
            </div>
          )}
        </>
      )}

      {/* Clear Custom Games Confirmation Modal */}
      {showClearConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm select-none">
          <div className="w-full max-w-sm bg-[#161124] border border-amber-600/60 rounded-2xl shadow-2xl overflow-hidden p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <span>Clear Custom Games</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  sounds.playBack();
                  setShowClearConfirm(false);
                }}
                className="p-1 rounded-lg bg-[#241b38] text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed mb-5">
              Remove all <strong className="text-white font-semibold">{customGamesCount}</strong> custom-added {customGamesCount === 1 ? 'game' : 'games'}? Built-in Amethyst presets and connected game catalogs remain untouched.
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  sounds.playBack();
                  setShowClearConfirm(false);
                }}
                className="px-4 py-2 rounded-xl bg-[#241b38] hover:bg-[#31254c] text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={() => {
                  sounds.playExplosion();
                  if (onClearCustomGames) onClearCustomGames();
                  setShowClearConfirm(false);
                }}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-black font-bold text-xs transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Custom</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[100] w-[196px] py-1.5 rounded-xl bg-[#181228] border border-[#3a2b57] shadow-[0_16px_40px_rgba(0,0,0,0.85)] backdrop-blur-md select-none"
        >
          <button
            type="button"
            onClick={() => {
              const target = contextMenu.game;
              setContextMenu(null);
              sounds.playLaunch();
              onPlayGame(target);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#8b5cf6] transition-colors cursor-pointer text-left"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Play</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = contextMenu.game;
              setContextMenu(null);
              sounds.playLaunch();
              const opened = openGameInAboutBlank(target);
              if (!opened) {
                showToast('Popup blocked — allow popups to open in about:blank.');
              }
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-[#8b5cf6] hover:text-white transition-colors cursor-pointer text-left"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Play In New Tab</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = contextMenu.game;
              setContextMenu(null);
              sounds.playSelect();
              toggleFavorite(target);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-[#8b5cf6] hover:text-white transition-colors cursor-pointer text-left"
          >
            <Star
              className={`w-3.5 h-3.5 ${
                favoriteMap[contextMenu.game.id] ? 'fill-amber-400 text-amber-400' : ''
              }`}
            />
            <span>{favoriteMap[contextMenu.game.id] ? 'Unfavorite' : 'Favorite'}</span>
          </button>

          {collections.length > 0 && (
            <>
              <div className="my-1 border-t border-[#2d2144]" />
              <div className="px-3.5 py-1 text-[10px] font-bold uppercase tracking-wider text-purple-300/75">
                Folders
              </div>
              {collections.map((col) => {
                const inFolder = col.games.some((g) => g.id === contextMenu.game.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      const target = contextMenu.game;
                      setContextMenu(null);
                      sounds.playSelect();
                      toggleGameInFolder(col.id, target);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#8b5cf6] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Folder className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{col.name}</span>
                    </span>
                    {inFolder && <span className="text-[10px] text-emerald-300 shrink-0">Added</span>}
                  </button>
                );
              })}
            </>
          )}

          <div className="my-1 border-t border-[#2d2144]" />

          <button
            type="button"
            onClick={() => {
              const target = contextMenu.game;
              setContextMenu(null);
              sounds.playBack();
              toggleHidden(target);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-red-600/80 hover:text-white transition-colors cursor-pointer text-left"
          >
            {hiddenMap[contextMenu.game.id] ? (
              <>
                <Eye className="w-3.5 h-3.5" />
                <span>Unhide</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5" />
                <span>Hide / Report Broken</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Subtle feedback toast */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[110] px-4 py-2 rounded-xl bg-[#1c152e] border border-[#4c3872] text-xs font-semibold text-white shadow-2xl pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
};
