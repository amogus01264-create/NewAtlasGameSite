import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EMULATOR_CONSOLES,
  EMULATOR_FAMILY_LABELS,
  EmulatorConsole,
  EmulatorFamily,
} from '../services/emulatorCatalog';
import {
  HomebrewGame,
  HomebrewPlatform,
  searchHomebrewGames,
} from '../services/homebrewService';
import { EmulatorPlayerModal } from './EmulatorPlayerModal';
import {
  ArrowLeft,
  Cpu,
  Upload,
  Play,
  ShieldCheck,
  X,
  FolderOpen,
  Search,
  Loader2,
  Gamepad2,
  AlertCircle,
} from 'lucide-react';
import { sounds } from '../services/soundEffects';

type FamilyFilter = 'all' | EmulatorFamily;

const MAX_LOCAL_FILE_BYTES = 1024 * 1024 * 1024; // 1 GB browser memory guard

const HOMEBREW_PLATFORM_BY_CONSOLE: Partial<Record<string, Exclude<HomebrewPlatform, 'ALL'>>> = {
  gb: 'GB',
  gbc: 'GBC',
  gba: 'GBA',
  nes: 'NES',
};

const HOMEBREW_ESTIMATE_BY_CONSOLE: Partial<Record<string, string>> = {
  gb: '925 free games',
  gbc: '453 free games',
  gba: '254 free games',
  nes: '25 free games',
};

const HomebrewCover: React.FC<{ src: string; title: string; platform: string }> = ({
  src,
  title,
  platform,
}) => {
  const [failed, setFailed] = useState(!src);

  if (failed || !src) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#23193b] via-[#171127] to-[#0f0b1a] flex flex-col items-center justify-center p-3 text-center">
        <span className="text-lg font-black text-purple-300/85 tracking-wider">{platform}</span>
        <Gamepad2 className="w-5 h-5 text-purple-400/50 mt-1" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      loading="lazy"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 [image-rendering:pixelated]"
    />
  );
};

export const EmulatorsScreen: React.FC = () => {
  const [familyFilter, setFamilyFilter] = useState<FamilyFilter>('all');

  // When a console is clicked, this opens that console's dedicated game browser
  const [activeConsole, setActiveConsole] = useState<EmulatorConsole | null>(null);

  // Per-console Homebrew Browser state
  const [queryInput, setQueryInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageTotal, setPageTotal] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [browserItems, setBrowserItems] = useState<HomebrewGame[]>([]);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserError, setBrowserError] = useState<string | null>(null);

  // Active emulator sessions
  const [activeHomebrew, setActiveHomebrew] = useState<HomebrewGame | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [romFile, setRomFile] = useState<File | null>(null);
  const [biosFile, setBiosFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isPlayingLocal, setIsPlayingLocal] = useState(false);

  const romInputRef = useRef<HTMLInputElement>(null);
  const biosInputRef = useRef<HTMLInputElement>(null);

  const activeHomebrewPlatform = activeConsole
    ? HOMEBREW_PLATFORM_BY_CONSOLE[activeConsole.id]
    : undefined;

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
      setPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [queryInput]);

  const loadConsoleGames = useCallback(
    async (targetPlatform: Exclude<HomebrewPlatform, 'ALL'>, targetPage: number, append: boolean) => {
      setBrowserLoading(true);
      setBrowserError(null);
      try {
        const res = await searchHomebrewGames({
          platform: targetPlatform,
          query: debouncedQuery,
          page: targetPage,
          results: 36,
        });
        setBrowserItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPage(res.page);
        setPageTotal(res.pageTotal);
        setTotalResults(res.total);
      } catch (err: any) {
        setBrowserError(err?.message || 'Unable to load games for this console right now.');
      } finally {
        setBrowserLoading(false);
      }
    },
    [debouncedQuery]
  );

  useEffect(() => {
    if (activeConsole && activeHomebrewPlatform) {
      loadConsoleGames(activeHomebrewPlatform, 1, false);
    } else {
      setBrowserItems([]);
      setBrowserError(null);
      setTotalResults(0);
      setPage(1);
      setPageTotal(1);
    }
  }, [activeConsole, activeHomebrewPlatform, loadConsoleGames]);

  const counts = useMemo(
    () => ({
      all: EMULATOR_CONSOLES.length,
      nintendo: EMULATOR_CONSOLES.filter((c) => c.family === 'nintendo').length,
      playstation: EMULATOR_CONSOLES.filter((c) => c.family === 'playstation').length,
    }),
    []
  );

  const filteredConsoles = useMemo(() => {
    if (familyFilter === 'all') return EMULATOR_CONSOLES;
    return EMULATOR_CONSOLES.filter((c) => c.family === familyFilter);
  }, [familyFilter]);

  const familyTabs: { id: FamilyFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All Consoles', count: counts.all },
    { id: 'nintendo', label: 'Nintendo', count: counts.nintendo },
    { id: 'playstation', label: 'PlayStation', count: counts.playstation },
  ];

  const handleOpenConsole = (consoleItem: EmulatorConsole) => {
    sounds.playSelect();
    setActiveConsole(consoleItem);
    setQueryInput('');
    setDebouncedQuery('');
    setRomFile(null);
    setBiosFile(null);
    setFileError(null);
    setUploadModalOpen(false);
    setIsPlayingLocal(false);
  };

  const handleBackToConsoles = () => {
    sounds.playBack();
    setActiveConsole(null);
    setQueryInput('');
    setDebouncedQuery('');
    setBrowserItems([]);
    setRomFile(null);
    setBiosFile(null);
    setFileError(null);
    setUploadModalOpen(false);
  };

  const handleRomSelected = (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_LOCAL_FILE_BYTES) {
      setFileError('This file is over 1 GB and may freeze a browser tab. Try a smaller or compressed file.');
      return;
    }
    setFileError(null);
    setRomFile(file);
    sounds.playSelect();
  };

  const handleBiosSelected = (file: File | null) => {
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) {
      setFileError('BIOS files are normally under 16 MB.');
      return;
    }
    setFileError(null);
    setBiosFile(file);
    sounds.playSelect();
  };

  // ================= VIEW 1: CONSOLES GRID =================
  if (!activeConsole) {
    return (
      <div className="relative z-10 w-full px-3 sm:px-6 lg:px-8 py-3 sm:py-4 select-none max-w-[1440px] mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Emulators
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Pick a console to open its game browser — {EMULATOR_CONSOLES.length} systems run right in your browser with no downloads
            </p>
          </div>

          <div className="inline-flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Free homebrew built in · local ROMs supported</span>
          </div>
        </div>

        {/* Family Filter Tabs */}
        <div className="flex items-center gap-1.5 p-1.5 mb-6 bg-[#140f20] border border-[#2c2142] rounded-xl overflow-x-auto no-scrollbar">
          {familyTabs.map((tab) => {
            const isActive = familyFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  sounds.playSelect();
                  setFamilyFilter(tab.id);
                }}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer ${
                  isActive
                    ? 'bg-[#8b5cf6] text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-[#211933]'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`tabular-nums text-[11px] ${isActive ? 'text-purple-100' : 'text-slate-500'}`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Console Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredConsoles.map((item) => {
            const homebrewCountLabel = HOMEBREW_ESTIMATE_BY_CONSOLE[item.id];
            return (
              <div
                key={item.id}
                onClick={() => handleOpenConsole(item)}
                className="atlas-tile group flex flex-col justify-between p-4 rounded-xl bg-[#161124] border border-[#2c2142] cursor-pointer shadow-lg"
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div
                      className="w-12 h-12 rounded-xl flex items-center justify-center text-xs font-black tracking-wide text-white shrink-0 border border-white/15 shadow-inner"
                      style={{ backgroundColor: item.accentHex }}
                    >
                      {item.shortName}
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-medium text-slate-400 tabular-nums">
                        {EMULATOR_FAMILY_LABELS[item.family]} · {item.year}
                      </div>
                      <div className="text-[11px] font-semibold mt-0.5 text-emerald-400">
                        {homebrewCountLabel ? homebrewCountLabel : 'Local ROM Ready'}
                      </div>
                    </div>
                  </div>

                  <h3 className="text-sm font-bold text-white group-hover:text-purple-300 transition-colors leading-snug">
                    {item.name}
                  </h3>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed line-clamp-2">
                    {item.description}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[#261c3a] flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 font-mono truncate">
                    {item.extensions.slice(0, 3).join(' ')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-300 group-hover:text-white shrink-0">
                    <Play className="w-3.5 h-3.5" />
                    Browse Games
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ================= VIEW 2: SELECTED CONSOLE GAME BROWSER =================
  return (
    <div className="relative z-10 w-full px-3 sm:px-6 lg:px-8 py-3 sm:py-4 select-none max-w-[1440px] mx-auto">
      {/* Console Browser Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={handleBackToConsoles}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1a1428] hover:bg-[#251c38] border border-[#34274f] text-slate-200 text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-purple-300" />
            <span>Consoles</span>
          </button>

          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center text-xs font-black tracking-wide text-white shrink-0 border border-white/15"
            style={{ backgroundColor: activeConsole.accentHex }}
          >
            {activeConsole.shortName}
          </div>

          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
              {activeConsole.name}
            </h1>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              {activeHomebrewPlatform
                ? `${totalResults > 0 ? totalResults.toLocaleString() : 'Free'} open-source ${activeConsole.shortName} games · click any game to play instantly`
                : `${EMULATOR_FAMILY_LABELS[activeConsole.family]} · ${activeConsole.year} · ${activeConsole.performanceNote}`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            sounds.playSelect();
            setRomFile(null);
            setBiosFile(null);
            setFileError(null);
            setUploadModalOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#8b5cf6] hover:bg-[#9d71ff] text-white text-xs font-bold rounded-xl shadow-lg transition-all cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Load Your Own {activeConsole.shortName} ROM</span>
        </button>
      </div>

      {/* Console-Specific Game Browser Content */}
      {activeHomebrewPlatform ? (
        <>
          {/* Search Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div className="relative w-full sm:w-96">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder={`Search ${activeConsole.shortName} games...`}
                className="w-full bg-[#161124] text-white text-xs pl-10 pr-8 py-2.5 rounded-xl border border-[#2f2447] focus:outline-none focus:border-[#a855f7]"
              />
              {queryInput && (
                <button
                  type="button"
                  onClick={() => setQueryInput('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Zero downloads — games run directly in your browser</span>
            </div>
          </div>

          {browserError && (
            <div className="mb-4 px-4 py-3 rounded-xl bg-red-950/35 border border-red-700/40 text-red-200 text-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{browserError}</span>
              </div>
              <button
                type="button"
                onClick={() => loadConsoleGames(activeHomebrewPlatform, 1, false)}
                className="text-red-200 hover:text-white font-semibold underline shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {browserLoading && browserItems.length === 0 ? (
            <div className="py-20 flex flex-col items-center justify-center gap-2.5 text-sm text-slate-300 bg-[#140f20]/70 rounded-2xl border border-[#2c2142]">
              <Loader2 className="w-6 h-6 text-purple-400 animate-spin" />
              <span>Loading {activeConsole.shortName} games...</span>
            </div>
          ) : browserItems.length === 0 ? (
            <div className="py-16 text-center bg-[#140f20]/70 rounded-2xl border border-[#2c2142]">
              <p className="text-sm text-slate-300 mb-3">
                No {activeConsole.shortName} games matched &ldquo;{debouncedQuery}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setQueryInput('')}
                className="px-4 py-2 rounded-xl bg-[#211933] hover:bg-[#2e2347] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Clear Search
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {browserItems.map((game) => (
                  <div
                    key={game.id}
                    onClick={() => {
                      sounds.playLaunch();
                      setActiveHomebrew(game);
                    }}
                    className="atlas-tile group flex flex-col rounded-xl overflow-hidden bg-[#161124] border border-[#2c2142] cursor-pointer shadow-lg"
                  >
                    <div className="relative w-full aspect-[4/3] bg-[#0e0a18] overflow-hidden">
                      <HomebrewCover
                        src={game.thumbnailUrl}
                        title={game.title}
                        platform={game.platform}
                      />
                      <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <div className="w-10 h-10 rounded-full bg-[#8b5cf6] flex items-center justify-center shadow-lg">
                          <Play className="w-4 h-4 fill-white text-white ml-0.5" />
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 flex flex-col gap-1 flex-1 justify-between">
                      <h3
                        className="text-xs font-semibold text-white group-hover:text-purple-300 transition-colors line-clamp-2 leading-snug"
                        title={game.title}
                      >
                        {game.title}
                      </h3>
                      <div className="text-[11px] text-slate-400 truncate">
                        {game.developer}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {page < pageTotal && (
                <div className="flex flex-col items-center gap-2 pt-8 pb-2">
                  <button
                    type="button"
                    disabled={browserLoading}
                    onClick={() => {
                      sounds.playSelect();
                      loadConsoleGames(activeHomebrewPlatform, page + 1, true);
                    }}
                    className="px-6 py-2.5 bg-[#1e1630] hover:bg-[#2a1f42] disabled:opacity-50 border border-[#3a2b57] text-white text-xs font-bold rounded-xl transition-colors cursor-pointer flex items-center gap-2"
                  >
                    {browserLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Load More {activeConsole.shortName} Games</span>
                  </button>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    Showing {browserItems.length.toLocaleString()} of {totalResults.toLocaleString()} free {activeConsole.shortName} games
                  </span>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        /* Consoles without a connected free homebrew feed yet (FDS, SNES, VB, N64, DS, PS1, PSP) */
        <div className="max-w-2xl mx-auto mt-6 p-6 sm:p-8 rounded-2xl bg-[#161124] border border-[#2c2142] shadow-xl space-y-5">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              {activeConsole.shortName} Browser Is Ready for Local ROMs
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-1 leading-relaxed">
              No free open-source game catalog is connected for {activeConsole.name} yet (free Homebrew Hub feeds currently cover <strong className="text-slate-200">GBA, GBC, GB, and NES</strong>). If you already have a {activeConsole.shortName} ROM file, drop it below to play directly in your browser without uploading anything.
            </p>
          </div>

          <input
            ref={romInputRef}
            type="file"
            accept={activeConsole.acceptAttr}
            className="hidden"
            onChange={(e) => {
              handleRomSelected(e.target.files?.[0] || null);
              e.target.value = '';
            }}
          />
          <div
            onClick={() => romInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleRomSelected(e.dataTransfer.files?.[0] || null);
            }}
            className={`p-8 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center text-center cursor-pointer transition-all ${
              romFile
                ? 'bg-emerald-950/20 border-emerald-500/60'
                : 'bg-[#110c1c] border-[#3a2b57] hover:border-[#8b5cf6]'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-[#8b5cf6]/15 border border-[#8b5cf6]/30 flex items-center justify-center mb-3 text-purple-300">
              {romFile ? <FolderOpen className="w-6 h-6 text-emerald-400" /> : <Upload className="w-6 h-6" />}
            </div>
            {romFile ? (
              <>
                <span className="text-sm font-bold text-white break-all">{romFile.name}</span>
                <span className="text-xs text-emerald-400 mt-1 tabular-nums">
                  {(romFile.size / (1024 * 1024)).toFixed(2)} MB · Ready to launch
                </span>
                <span className="text-[11px] text-slate-400 mt-2 underline">
                  Click to choose another file
                </span>
              </>
            ) : (
              <>
                <span className="text-sm font-bold text-white">
                  Drop your {activeConsole.shortName} ROM file here
                </span>
                <span className="text-xs text-slate-400 mt-1 font-mono">
                  Supports {activeConsole.extensions.join(', ')}
                </span>
              </>
            )}
          </div>

          {activeConsole.biosRecommended && (
            <div className="p-3.5 rounded-xl bg-[#110c1c] border border-[#2c2142] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                  <span>BIOS File (Optional)</span>
                </div>
                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                  {biosFile ? biosFile.name : activeConsole.biosRecommended}
                </div>
              </div>
              <input
                ref={biosInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  handleBiosSelected(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => biosInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-[#201833] hover:bg-[#2c2145] border border-[#3a2b57] text-xs font-semibold text-purple-200 shrink-0 cursor-pointer"
              >
                {biosFile ? 'Change' : 'Choose'}
              </button>
            </div>
          )}

          {fileError && (
            <p className="text-xs text-red-400 font-medium">{fileError}</p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>Stays private on your device</span>
            </div>
            <button
              type="button"
              disabled={!romFile}
              onClick={() => {
                sounds.playLaunch();
                setIsPlayingLocal(true);
              }}
              className="flex items-center gap-2 px-5 py-2.5 bg-[#8b5cf6] hover:bg-[#9d71ff] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-lg transition-all cursor-pointer"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>Launch {activeConsole.shortName}</span>
            </button>
          </div>
        </div>
      )}

      {/* Optional Local ROM Upload Modal (triggered from top-right button while browsing) */}
      {uploadModalOpen && !isPlayingLocal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md select-none">
          <div className="relative w-full max-w-lg bg-[#161024] border border-[#32254c] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 bg-[#1e1630] border-b border-[#32254c]">
              <h2 className="text-base font-bold text-white">
                Load Your Own {activeConsole.shortName} ROM
              </h2>
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg bg-[#281e40] hover:bg-[#342754] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <input
                ref={romInputRef}
                type="file"
                accept={activeConsole.acceptAttr}
                className="hidden"
                onChange={(e) => {
                  handleRomSelected(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <div
                onClick={() => romInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleRomSelected(e.dataTransfer.files?.[0] || null);
                }}
                className={`p-6 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center text-center cursor-pointer transition-all ${
                  romFile
                    ? 'bg-emerald-950/20 border-emerald-500/60'
                    : 'bg-[#110c1c] border-[#3a2b57] hover:border-[#8b5cf6]'
                }`}
              >
                <div className="w-11 h-11 rounded-xl bg-[#8b5cf6]/15 border border-[#8b5cf6]/30 flex items-center justify-center mb-2.5 text-purple-300">
                  {romFile ? <FolderOpen className="w-5 h-5 text-emerald-400" /> : <Upload className="w-5 h-5" />}
                </div>
                {romFile ? (
                  <>
                    <span className="text-sm font-bold text-white break-all">{romFile.name}</span>
                    <span className="text-xs text-emerald-400 mt-1 tabular-nums">
                      {(romFile.size / (1024 * 1024)).toFixed(2)} MB · Ready to launch
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-sm font-bold text-white">
                      Drop your {activeConsole.shortName} ROM file here
                    </span>
                    <span className="text-xs text-slate-400 mt-1 font-mono">
                      Supports {activeConsole.extensions.join(', ')}
                    </span>
                  </>
                )}
              </div>

              {activeConsole.biosRecommended && (
                <div className="p-3 rounded-xl bg-[#110c1c] border border-[#2c2142] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                      <span>BIOS File (Optional)</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      {biosFile ? biosFile.name : activeConsole.biosRecommended}
                    </div>
                  </div>
                  <input
                    ref={biosInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      handleBiosSelected(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => biosInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-[#201833] hover:bg-[#2c2145] border border-[#3a2b57] text-xs font-semibold text-purple-200 shrink-0 cursor-pointer"
                  >
                    {biosFile ? 'Change' : 'Choose'}
                  </button>
                </div>
              )}

              {fileError && <p className="text-xs text-red-400 font-medium">{fileError}</p>}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[#201833] hover:bg-[#2c2145] text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!romFile}
                  onClick={() => {
                    sounds.playLaunch();
                    setUploadModalOpen(false);
                    setIsPlayingLocal(true);
                  }}
                  className="flex items-center gap-2 px-5 py-2 bg-[#8b5cf6] hover:bg-[#9d71ff] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Launch {activeConsole.shortName}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Active Zero-Download Homebrew Game Session */}
      {activeHomebrew && (
        <EmulatorPlayerModal
          consoleItem={activeConsole}
          remoteRomUrl={activeHomebrew.romUrl}
          remoteTitle={activeHomebrew.title}
          onClose={() => setActiveHomebrew(null)}
        />
      )}

      {/* Active Local ROM Session */}
      {romFile && isPlayingLocal && (
        <EmulatorPlayerModal
          consoleItem={activeConsole}
          romFile={romFile}
          biosFile={biosFile}
          onChangeRom={() => {
            setIsPlayingLocal(false);
            setUploadModalOpen(true);
          }}
          onClose={() => {
            setIsPlayingLocal(false);
            setRomFile(null);
            setBiosFile(null);
          }}
        />
      )}
    </div>
  );
};
