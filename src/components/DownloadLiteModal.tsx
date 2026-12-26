import React, { useMemo, useState } from 'react';
import { X, Download, Search, Check, Loader2, Gamepad2, WifiOff, Globe } from 'lucide-react';
import { CustomGame } from '../types';
import { sounds } from '../services/soundEffects';

interface DownloadLiteModalProps {
  isOpen: boolean;
  onClose: () => void;
  allGames: CustomGame[];
}

const MAX_SELECTED = 12;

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
}) => {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const gameById = useMemo(() => {
    const map = new Map<string, CustomGame>();
    for (const g of allGames) {
      map.set(g.id, g);
    }
    return map;
  }, [allGames]);

  const selectedGames = useMemo(
    () => selectedIds.map((id) => gameById.get(id)).filter((g): g is CustomGame => Boolean(g)),
    [selectedIds, gameById]
  );

  const filteredGames = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allGames
      .filter((g) => {
        if (sourceFilter === 'local') {
          if (!g.isPreset && g.source !== 'custom' && g.source !== 'preset') return false;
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
  }, [allGames, search, sourceFilter]);

  if (!isOpen) return null;

  const toggleGame = (id: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        sounds.playBack();
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= MAX_SELECTED) {
        setErrorMsg(`You can pick up to ${MAX_SELECTED} games per download.`);
        return prev;
      }
      sounds.playSelect();
      return [...prev, id];
    });
  };

  const handleDownload = async () => {
    if (selectedGames.length === 0 || downloading) return;
    setDownloading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const payload = {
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
      const totalCount = Number(response.headers.get('X-Amethyst-Total-Count') || selectedGames.length);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'amethyst-lite.html';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);

      sounds.playSelect();
      const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
      setSuccessMsg(
        `Downloaded amethyst-lite.html (${sizeMb} MB) · ${offlineCount}/${totalCount} embedded offline-ready.`
      );
    } catch (err: any) {
      sounds.playBack();
      setErrorMsg(err?.message || 'Could not build the HTML download.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
      <div className="relative w-full max-w-3xl max-h-[88vh] bg-[#161024] border border-[#32254c] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-[#1e1630] border-b border-[#32254c] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-purple-900/40 border border-purple-500/40 flex items-center justify-center text-purple-300 shrink-0">
              <Download className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-white tracking-wide">
                Download Amethyst Lite HTML
              </h2>
              <p className="text-xs text-slate-400">
                Pick up to {MAX_SELECTED} games to pack into a stripped-down standalone HTML file with just the Amethyst logo and your chosen games.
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

        {/* Selected Games Tray */}
        <div className="px-5 py-3 bg-[#120c1f] border-b border-[#2a1e42] shrink-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-purple-300">
              Selected ({selectedGames.length} / {MAX_SELECTED})
            </span>
            {selectedGames.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
              >
                Clear all
              </button>
            )}
          </div>
          {selectedGames.length === 0 ? (
            <p className="text-xs text-slate-500">
              Click games below to include them. Tip: <span className="text-emerald-400 font-semibold">GN-Math</span> games are mostly single-file HTML and embed best offline.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
              {selectedGames.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => toggleGame(g.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-purple-900/40 hover:bg-purple-800/50 border border-purple-500/40 text-xs font-semibold text-purple-100 cursor-pointer"
                  title="Remove from download"
                >
                  <span className="truncate max-w-[160px]">{g.title}</span>
                  <X className="w-3 h-3 text-purple-300 shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Search & Source Filters */}
        <div className="px-5 py-3 bg-[#161024] border-b border-[#2a1e42] space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search games to include..."
              className="w-full pl-9 pr-3 py-2 bg-[#0f0b18] border border-[#32254c] focus:border-purple-500 rounded-lg text-sm text-white placeholder-slate-500 outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SOURCE_FILTERS.map((f) => {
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
        </div>

        {/* Game Picker Grid */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {filteredGames.length === 0 ? (
            <div className="text-center py-12 text-sm text-slate-400">
              No matching games found.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {filteredGames.map((game) => {
                const isSelected = selectedSet.has(game.id);
                const likelyOffline = game.source === 'gnmath';
                return (
                  <button
                    key={game.id}
                    type="button"
                    onClick={() => toggleGame(game.id)}
                    className={`relative flex items-center gap-2.5 p-2 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-purple-900/35 border-purple-400 ring-1 ring-purple-500/40'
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
                      <div className="flex items-center gap-1 mt-0.5 text-[10px] text-slate-400 truncate">
                        {likelyOffline ? (
                          <WifiOff className="w-3 h-3 text-emerald-400 shrink-0" />
                        ) : (
                          <Globe className="w-3 h-3 text-purple-300 shrink-0" />
                        )}
                        <span className="truncate">{game.sourceName || 'Amethyst'}</span>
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
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-[#1e1630] border-t border-[#32254c] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 text-xs">
            {errorMsg ? (
              <span className="text-red-300 font-semibold">{errorMsg}</span>
            ) : successMsg ? (
              <span className="text-emerald-300 font-semibold">{successMsg}</span>
            ) : (
              <span className="text-slate-400">
                Strips music, streams, friends, accounts & extra UI — keeps just the Amethyst logo, theme, and selected games.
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
              disabled={selectedGames.length === 0 || downloading}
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
