import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  Gamepad2,
  Music2,
  Shuffle,
  Download,
  Shield,
  Settings,
  Compass,
  Loader2,
  CornerDownLeft,
  Clock,
  Heart,
} from 'lucide-react';
import { CustomGame, MusicTrack, NavTab } from '../types';
import { formatDuration, searchMusicTracks } from '../services/musicService';
import { loadHiddenGamesMap, RecentGameEntry } from '../services/qolService';
import { sounds } from '../services/soundEffects';

interface QuickSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  allGames: CustomGame[];
  recentGames: RecentGameEntry[];
  likedTracks: MusicTrack[];
  musicQueue: MusicTrack[];
  onPlayGame: (game: CustomGame) => void;
  onPlayTrack: (track: MusicTrack) => void;
  onNavigateTab: (tab: NavTab) => void;
  onSurpriseMe: () => void;
  onOpenDownloadLite: () => void;
  onOpenTabCloak: () => void;
  onOpenSettings: () => void;
}

type SearchResultItem = {
  id: string;
  group: 'Actions' | 'Recent' | 'Games' | 'Music';
  title: string;
  subtitle: string;
  badge?: string;
  thumbnail?: string;
  kind: 'action' | 'game' | 'track';
  onSelect: () => void;
};

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  isOpen,
  onClose,
  allGames,
  recentGames,
  likedTracks,
  musicQueue,
  onPlayGame,
  onPlayTrack,
  onNavigateTab,
  onSurpriseMe,
  onOpenDownloadLite,
  onOpenTabCloak,
  onOpenSettings,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [liveTracks, setLiveTracks] = useState<MusicTrack[]>([]);
  const [searchingMusic, setSearchingMusic] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setLiveTracks([]);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 10);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  // Debounced live music search when typing >= 2 chars
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setLiveTracks([]);
      setSearchingMusic(false);
      return;
    }

    let cancelled = false;
    setSearchingMusic(true);
    const timer = window.setTimeout(() => {
      searchMusicTracks(trimmed, 'all')
        .then((tracks) => {
          if (!cancelled) {
            setLiveTracks(tracks.slice(0, 6));
          }
        })
        .catch(() => {
          if (!cancelled) setLiveTracks([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingMusic(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, query]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const hiddenMap = loadHiddenGamesMap();
    const visibleGames = allGames.filter((g) => !hiddenMap[g.id]);

    const actions: SearchResultItem[] = [
      {
        id: 'act-surprise',
        group: 'Actions',
        title: 'Surprise Me (Random Game)',
        subtitle: 'Jump straight into a random game from the library',
        kind: 'action',
        onSelect: () => {
          sounds.playLaunch();
          onClose();
          onSurpriseMe();
        },
      },
      {
        id: 'act-lite',
        group: 'Actions',
        title: 'Download Amethyst Lite HTML',
        subtitle: 'Export chosen games and songs as a single file',
        kind: 'action',
        onSelect: () => {
          sounds.playSelect();
          onClose();
          onOpenDownloadLite();
        },
      },
      {
        id: 'act-cloak',
        group: 'Actions',
        title: 'Tab Cloaker & Disguise',
        subtitle: 'Change browser tab title and icon',
        kind: 'action',
        onSelect: () => {
          sounds.playSelect();
          onClose();
          onOpenTabCloak();
        },
      },
      {
        id: 'act-settings',
        group: 'Actions',
        title: 'Settings & Backup (.json)',
        subtitle: 'Profile, audio, backup & restore library',
        kind: 'action',
        onSelect: () => {
          sounds.playSelect();
          onClose();
          onOpenSettings();
        },
      },
      ...(['HOME', 'GAMES', 'EMULATORS', 'MUSIC', 'STREAMS', 'FRIENDS'] as NavTab[]).map(
        (tab) => ({
          id: `nav-${tab}`,
          group: 'Actions' as const,
          title: `Go to ${tab.charAt(0) + tab.slice(1).toLowerCase()}`,
          subtitle: `Switch tab to ${tab}`,
          kind: 'action' as const,
          onSelect: () => {
            sounds.playBumper();
            onClose();
            onNavigateTab(tab);
          },
        })
      ),
    ];

    const filteredActions = q
      ? actions.filter(
          (a) =>
            a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q)
        )
      : actions.slice(0, 5);

    const recentItems: SearchResultItem[] = !q
      ? recentGames
          .filter((entry) => !hiddenMap[entry.game.id])
          .slice(0, 4)
          .map((entry) => ({
            id: `recent-${entry.game.id}`,
            group: 'Recent',
            title: entry.game.title,
            subtitle: `${entry.game.genre} · ${entry.game.sourceName || 'Amethyst'}`,
            thumbnail: entry.game.thumbnail,
            badge: 'Recent',
            kind: 'game',
            onSelect: () => {
              sounds.playLaunch();
              onClose();
              onPlayGame(entry.game);
            },
          }))
      : [];

    const matchedGames: SearchResultItem[] = (q
      ? visibleGames.filter(
          (g) =>
            g.title.toLowerCase().includes(q) ||
            (g.genre || '').toLowerCase().includes(q) ||
            (g.sourceName || '').toLowerCase().includes(q)
        )
      : []
    )
      .slice(0, 10)
      .map((g) => ({
        id: `game-${g.id}`,
        group: 'Games',
        title: g.title,
        subtitle: `${g.genre} · ${g.sourceName || 'Amethyst'}`,
        thumbnail: g.thumbnail,
        kind: 'game',
        onSelect: () => {
          sounds.playLaunch();
          onClose();
          onPlayGame(g);
        },
      }));

    // Merge local tracks (liked + queue) and live search results without duplicates
    const seenTrackIds = new Set<string>();
    const musicCandidates: Array<{ track: MusicTrack; badge?: string }> = [];
    for (const t of likedTracks) {
      if (seenTrackIds.has(t.id)) continue;
      if (!q || t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)) {
        seenTrackIds.add(t.id);
        musicCandidates.push({ track: t, badge: 'Liked' });
      }
    }
    for (const t of musicQueue) {
      if (seenTrackIds.has(t.id)) continue;
      if (!q || t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)) {
        seenTrackIds.add(t.id);
        musicCandidates.push({ track: t, badge: 'Queue' });
      }
    }
    for (const t of liveTracks) {
      if (seenTrackIds.has(t.id)) continue;
      seenTrackIds.add(t.id);
      musicCandidates.push({ track: t, badge: t.sourceName });
    }

    const matchedMusic: SearchResultItem[] = musicCandidates
      .slice(0, q ? 8 : 3)
      .map(({ track, badge }) => ({
        id: `track-${track.id}`,
        group: 'Music',
        title: track.title,
        subtitle: `${track.artist}${track.durationSec > 0 ? ` · ${formatDuration(track.durationSec)}` : ''}`,
        badge,
        thumbnail: track.artwork,
        kind: 'track',
        onSelect: () => {
          sounds.playSelect();
          onClose();
          onPlayTrack(track);
        },
      }));

    return [...recentItems, ...matchedGames, ...matchedMusic, ...filteredActions];
  }, [
    query,
    allGames,
    recentGames,
    likedTracks,
    musicQueue,
    liveTracks,
    onClose,
    onPlayGame,
    onPlayTrack,
    onNavigateTab,
    onSurpriseMe,
    onOpenDownloadLite,
    onOpenTabCloak,
    onOpenSettings,
  ]);

  useEffect(() => {
    setActiveIndex((idx) => (results.length === 0 ? 0 : Math.min(idx, results.length - 1)));
  }, [results.length]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) setActiveIndex((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) setActiveIndex((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      results[activeIndex]?.onSelect();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      sounds.playBack();
      onClose();
    }
  };

  let lastGroup: string | null = null;

  const renderIcon = (item: SearchResultItem) => {
    if (item.id === 'act-surprise') return <Shuffle className="w-4 h-4 text-emerald-300" />;
    if (item.id === 'act-lite') return <Download className="w-4 h-4 text-purple-300" />;
    if (item.id === 'act-cloak') return <Shield className="w-4 h-4 text-purple-300" />;
    if (item.id === 'act-settings') return <Settings className="w-4 h-4 text-slate-300" />;
    if (item.group === 'Recent') return <Clock className="w-4 h-4 text-purple-300" />;
    if (item.kind === 'track') {
      return item.badge === 'Liked' ? (
        <Heart className="w-4 h-4 text-rose-400" />
      ) : (
        <Music2 className="w-4 h-4 text-purple-300" />
      );
    }
    if (item.kind === 'game') return <Gamepad2 className="w-4 h-4 text-purple-300" />;
    return <Compass className="w-4 h-4 text-slate-300" />;
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[8vh] sm:pt-[12vh] px-3 sm:px-4 bg-black/80 backdrop-blur-md"
      onClick={() => {
        sounds.playBack();
        onClose();
      }}
    >
      <div
        className="w-full max-w-xl bg-[#150f23] border border-[#3a2a5c] rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col max-h-[76dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#2b2046] bg-[#1a132c]">
          <Search className="w-4.5 h-4.5 text-purple-300 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search games, songs, tabs, or actions..."
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-400 outline-none"
          />
          {searchingMusic && <Loader2 className="w-4 h-4 text-purple-300 animate-spin shrink-0" />}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-bold text-slate-400 bg-[#120c1f] border border-[#352652] rounded">
            Esc
          </kbd>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {results.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              No games, songs, or actions match "{query}".
            </div>
          ) : (
            results.map((item, idx) => {
              const showHeader = item.group !== lastGroup;
              lastGroup = item.group;
              const isSelected = idx === activeIndex;
              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div className="px-3 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-purple-300/80">
                      {item.group}
                    </div>
                  )}
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#8b5cf6]/25 border border-purple-400/50 text-white'
                        : 'border border-transparent hover:bg-[#221938] text-slate-200'
                    }`}
                  >
                    <div className="w-9 h-9 rounded-lg overflow-hidden bg-[#0e0a17] border border-[#32254c] flex items-center justify-center shrink-0">
                      {item.thumbnail ? (
                        <img
                          src={item.thumbnail}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      ) : (
                        renderIcon(item)
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs sm:text-sm font-bold truncate">{item.title}</div>
                      <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                    </div>
                    {item.badge && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#231938] text-purple-200 border border-[#3a2a5c] shrink-0 hidden sm:inline">
                        {item.badge}
                      </span>
                    )}
                    {isSelected && (
                      <CornerDownLeft className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 bg-[#120c1f] border-t border-[#2b2046] flex items-center justify-between text-[11px] text-slate-400">
          <div className="flex items-center gap-3">
            <span>
              <strong className="text-slate-200">↑↓</strong> Navigate
            </span>
            <span>
              <strong className="text-slate-200">Enter</strong> Open
            </span>
          </div>
          <span className="hidden sm:inline">
            Shortcut: <strong className="text-purple-300">Ctrl+K</strong> or{' '}
            <strong className="text-purple-300">/</strong>
          </span>
        </div>
      </div>
    </div>
  );
};
