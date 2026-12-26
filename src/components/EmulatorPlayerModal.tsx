import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EmulatorConsole } from '../services/emulatorCatalog';
import { X, Maximize2, Minimize2, RotateCcw, FolderOpen, ShieldCheck, Loader2, AlertCircle } from 'lucide-react';
import { sounds } from '../services/soundEffects';

interface EmulatorPlayerModalProps {
  consoleItem: EmulatorConsole;
  romFile?: File | null;
  biosFile?: File | null;
  remoteRomUrl?: string | null;
  remoteTitle?: string | null;
  onChangeRom?: () => void;
  onClose: () => void;
}

function escapeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export const EmulatorPlayerModal: React.FC<EmulatorPlayerModalProps> = ({
  consoleItem,
  romFile,
  biosFile,
  remoteRomUrl,
  remoteTitle,
  onChangeRom,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [blobUrls, setBlobUrls] = useState<{ romUrl: string; biosUrl?: string } | null>(null);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let createdRomUrl: string | null = null;
    let createdBiosUrl: string | null = null;

    const prepare = async () => {
      setLoadError(null);
      setBlobUrls(null);

      if (romFile) {
        createdRomUrl = URL.createObjectURL(romFile);
        if (biosFile) {
          createdBiosUrl = URL.createObjectURL(biosFile);
        }
        setBlobUrls({ romUrl: createdRomUrl, biosUrl: createdBiosUrl || undefined });
        return;
      }

      if (remoteRomUrl) {
        setLoadingRemote(true);
        try {
          const resp = await fetch(remoteRomUrl);
          if (!resp.ok) {
            throw new Error(`Could not load ROM (HTTP ${resp.status}).`);
          }
          const blob = await resp.blob();
          if (cancelled) return;
          createdRomUrl = URL.createObjectURL(blob);
          setBlobUrls({ romUrl: createdRomUrl });
        } catch (err: any) {
          if (!cancelled) {
            setLoadError(err?.message || 'Unable to stream this game right now.');
          }
        } finally {
          if (!cancelled) setLoadingRemote(false);
        }
      }
    };

    prepare();

    return () => {
      cancelled = true;
      if (createdRomUrl) URL.revokeObjectURL(createdRomUrl);
      if (createdBiosUrl) URL.revokeObjectURL(createdBiosUrl);
    };
  }, [romFile, biosFile, remoteRomUrl]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const gameTitle = useMemo(() => {
    if (remoteTitle) return remoteTitle;
    if (romFile) return romFile.name.replace(/\.[^/.]+$/, '');
    return consoleItem.name;
  }, [remoteTitle, romFile, consoleItem.name]);

  const srcDoc = useMemo(() => {
    if (!blobUrls || !consoleItem.ejsCore) return '';

    const supportsThreads =
      typeof window !== 'undefined' &&
      Boolean((window as Window & { crossOriginIsolated?: boolean }).crossOriginIsolated);
    const safeCore = escapeJsonForInlineScript(consoleItem.ejsCore);
    const safeGameUrl = escapeJsonForInlineScript(blobUrls.romUrl);
    const safeGameName = escapeJsonForInlineScript(gameTitle);
    const safeBiosLine = blobUrls.biosUrl
      ? `window.EJS_biosUrl = ${escapeJsonForInlineScript(blobUrls.biosUrl)};`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${consoleItem.shortName} Emulator</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #0b0912;
      overflow: hidden;
      font-family: system-ui, -apple-system, sans-serif;
    }
    #game {
      width: 100%;
      height: 100%;
    }
  </style>
</head>
<body>
  <div id="game"></div>
  <script>
    window.EJS_player = '#game';
    window.EJS_core = ${safeCore};
    window.EJS_gameUrl = ${safeGameUrl};
    window.EJS_gameName = ${safeGameName};
    window.EJS_pathtodata = 'https://cdn.emulatorjs.org/stable/data/';
    window.EJS_color = '#8b5cf6';
    window.EJS_startOnLoaded = true;
    window.EJS_threads = ${supportsThreads ? 'true' : 'false'};
    window.EJS_AdUrl = '';
    ${safeBiosLine}
  </script>
  <script src="https://cdn.emulatorjs.org/stable/data/loader.js"></script>
</body>
</html>`;
  }, [blobUrls, consoleItem.ejsCore, consoleItem.shortName, gameTitle]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked by iframe permissions policy
    }
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 flex flex-col bg-[#08060e] select-none"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#140f20] border-b border-[#2c2142] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[10px] font-black text-white shrink-0 border border-white/15"
            style={{ backgroundColor: consoleItem.accentHex }}
          >
            {consoleItem.shortName}
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-white truncate">
              {gameTitle}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span>{consoleItem.name}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <ShieldCheck className="w-3 h-3" />
                {remoteRomUrl ? 'Zero-download browser session' : 'Local in-browser session'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onChangeRom && (
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                onChangeRom();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#201833] hover:bg-[#2c2145] border border-[#3a2b57] text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
              title="Load a different ROM file"
            >
              <FolderOpen className="w-3.5 h-3.5 text-purple-300" />
              <span className="hidden sm:inline">Change ROM</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              sounds.playSelect();
              setReloadNonce((n) => n + 1);
            }}
            disabled={!srcDoc}
            className="p-2 rounded-lg bg-[#201833] hover:bg-[#2c2145] disabled:opacity-40 border border-[#3a2b57] text-slate-200 transition-colors cursor-pointer"
            title="Restart emulator"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2 rounded-lg bg-[#201833] hover:bg-[#2c2145] border border-[#3a2b57] text-slate-200 transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              sounds.playBack();
              onClose();
            }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 border border-red-700/50 text-red-200 text-xs font-semibold transition-colors cursor-pointer"
            title="Close emulator"
          >
            <X className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Exit</span>
          </button>
        </div>
      </div>

      {/* Emulator Viewport */}
      <div className="relative flex-1 bg-black">
        {loadError ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertCircle className="w-8 h-8 text-red-400" />
            <p className="text-sm text-red-200 font-semibold">{loadError}</p>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#201833] hover:bg-[#2c2145] text-white text-xs font-semibold cursor-pointer"
            >
              Back to Emulators
            </button>
          </div>
        ) : srcDoc ? (
          <iframe
            key={`${consoleItem.id}-${reloadNonce}-${gameTitle}`}
            title={`${consoleItem.name} - ${gameTitle}`}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-downloads"
            allow="autoplay; fullscreen; gamepad"
            className="w-full h-full border-0"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 text-sm text-slate-300">
            <Loader2 className="w-6 h-6 text-purple-400 animate-spin" />
            <span>
              {loadingRemote ? `Streaming ${gameTitle} into browser memory...` : 'Preparing emulator...'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
