import { CustomGame, MusicPlaylist, MusicTrack } from '../types';
import { atlasStorage, safeLocalStorage } from './storageService';

export const FAVORITES_STORAGE_KEY = 'amethyst_favorite_games';
export const HIDDEN_STORAGE_KEY = 'amethyst_hidden_games';
export const RECENT_GAMES_STORAGE_KEY = 'amethyst_recent_games';
export const COLLECTIONS_STORAGE_KEY = 'amethyst_game_collections';
export const LITE_PRESET_STORAGE_KEY = 'amethyst_lite_preset';
export const LIBRARY_UPDATED_EVENT = 'amethyst-library-updated';

const MAX_RECENT_GAMES = 12;
const MAX_COLLECTIONS = 24;
const MAX_GAMES_PER_COLLECTION = 120;

export interface RecentGameEntry {
  game: CustomGame;
  playedAt: number;
}

export interface GameCollection {
  id: string;
  name: string;
  games: CustomGame[];
}

export interface LiteExportPreset {
  gameIds: string[];
  trackIds: string[];
  tracks?: MusicTrack[];
  customTitle?: string;
  customIcon?: string;
  savedAt: number;
}

export interface LiteIconPreset {
  id: string;
  label: string;
  iconUrl: string;
}

export const LITE_ICON_PRESETS: LiteIconPreset[] = [
  { id: 'amethyst', label: 'Amethyst', iconUrl: '/favicon.svg' },
  {
    id: 'classroom',
    label: 'Classroom',
    iconUrl: 'https://ssl.gstatic.com/classroom/favicon.png',
  },
  {
    id: 'drive',
    label: 'Drive',
    iconUrl: 'https://ssl.gstatic.com/images/branding/product/1x/drive_2020q4_32dp.png',
  },
  {
    id: 'docs',
    label: 'Docs',
    iconUrl: 'https://ssl.gstatic.com/docs/documents/images/kix-favicon7.ico',
  },
  {
    id: 'notes',
    label: 'Notes',
    iconUrl: 'https://ssl.gstatic.com/keep/keep_2020q4v2.ico',
  },
];

export interface AmethystBackupPayload {
  version: 1;
  exportedAt: string;
  customGames: CustomGame[];
  favorites: Record<string, CustomGame>;
  hidden: Record<string, CustomGame>;
  recentGames: RecentGameEntry[];
  collections: GameCollection[];
  likedTracks: MusicTrack[];
  playlists: MusicPlaylist[];
  litePreset: LiteExportPreset | null;
}

export function emitLibraryUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(LIBRARY_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

function readJsonSafe<T>(key: string, fallback: T): T {
  try {
    const raw = safeLocalStorage.getItem(key) || atlasStorage.getItemSync(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonSafe(key: string, value: unknown): void {
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length < 48000) {
      safeLocalStorage.setItem(key, serialized);
    } else {
      atlasStorage.setItemSync(key, serialized);
    }
  } catch {
    // ignore quota errors
  }
}

function isValidHttpOrRelativeUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('data:image/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeGame(raw: any): CustomGame | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 140);
  const title = String(raw.title || '').trim().slice(0, 160);
  const url = String(raw.url || '').trim();
  if (!id || !title || !url) return null;
  if (!isValidHttpOrRelativeUrl(url) && !raw.htmlContent) return null;

  return {
    id,
    title,
    originalTitle: raw.originalTitle ? String(raw.originalTitle).slice(0, 160) : undefined,
    url: url.slice(0, 1000),
    proxyPath: typeof raw.proxyPath === 'string' && raw.proxyPath.startsWith('/') ? raw.proxyPath.slice(0, 500) : undefined,
    truffledPath: typeof raw.truffledPath === 'string' ? raw.truffledPath.slice(0, 500) : undefined,
    thumbnail: typeof raw.thumbnail === 'string' ? raw.thumbnail.slice(0, 1000) : '',
    fallbackThumbnail:
      typeof raw.fallbackThumbnail === 'string' ? raw.fallbackThumbnail.slice(0, 1000) : undefined,
    genre: String(raw.genre || 'Arcade').slice(0, 40),
    description: String(raw.description || '').slice(0, 500),
    addedAt: typeof raw.addedAt === 'string' ? raw.addedAt : new Date().toISOString(),
    playedCount: Math.max(0, Number(raw.playedCount) || 0),
    lastPlayed: typeof raw.lastPlayed === 'string' ? raw.lastPlayed : undefined,
    favorite: Boolean(raw.favorite),
    launchMode: raw.launchMode === 'proxy' ? 'proxy' : 'direct',
    isPreset: Boolean(raw.isPreset),
    source: typeof raw.source === 'string' ? (raw.source as CustomGame['source']) : undefined,
    sourceName: typeof raw.sourceName === 'string' ? raw.sourceName.slice(0, 60) : undefined,
    isWebport: Boolean(raw.isWebport),
    popular: Boolean(raw.popular),
  };
}

function sanitizeTrack(raw: any): MusicTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 140);
  const title = String(raw.title || '').trim().slice(0, 160);
  if (!id || !title) return null;
  const source = String(raw.source || 'direct') as MusicTrack['source'];
  const playbackType = String(raw.playbackType || 'resolve') as MusicTrack['playbackType'];
  return {
    id,
    title,
    artist: String(raw.artist || 'Unknown Artist').slice(0, 140),
    album: typeof raw.album === 'string' ? raw.album.slice(0, 140) : undefined,
    artwork: typeof raw.artwork === 'string' ? raw.artwork.slice(0, 1000) : '',
    durationSec: Math.max(0, Math.min(14400, Number(raw.durationSec) || 0)),
    source,
    sourceName: String(raw.sourceName || 'Music').slice(0, 40),
    sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl.slice(0, 1000) : '',
    playbackType,
    playbackId: typeof raw.playbackId === 'string' ? raw.playbackId.slice(0, 140) : undefined,
    streamUrl: typeof raw.streamUrl === 'string' ? raw.streamUrl.slice(0, 1500) : undefined,
    previewUrl: typeof raw.previewUrl === 'string' ? raw.previewUrl.slice(0, 1500) : undefined,
  };
}

function sanitizeGameMap(raw: any): Record<string, CustomGame> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CustomGame> = {};
  for (const [k, v] of Object.entries(raw)) {
    const clean = sanitizeGame(v);
    if (clean && k) {
      out[String(k).slice(0, 140)] = clean;
    }
  }
  return out;
}

export function loadFavoriteGamesMap(): Record<string, CustomGame> {
  return sanitizeGameMap(readJsonSafe<Record<string, CustomGame>>(FAVORITES_STORAGE_KEY, {}));
}

export function saveFavoriteGamesMap(map: Record<string, CustomGame>): void {
  writeJsonSafe(FAVORITES_STORAGE_KEY, map);
  emitLibraryUpdated();
}

export function getFavoriteGamesList(): CustomGame[] {
  const favs = loadFavoriteGamesMap();
  const hidden = loadHiddenGamesMap();
  return Object.values(favs)
    .filter((g) => !hidden[g.id])
    .sort((a, b) => a.title.localeCompare(b.title));
}

export function loadHiddenGamesMap(): Record<string, CustomGame> {
  return sanitizeGameMap(readJsonSafe<Record<string, CustomGame>>(HIDDEN_STORAGE_KEY, {}));
}

export function saveHiddenGamesMap(map: Record<string, CustomGame>): void {
  writeJsonSafe(HIDDEN_STORAGE_KEY, map);
  emitLibraryUpdated();
}

export function loadRecentGames(): RecentGameEntry[] {
  const raw = readJsonSafe<any[]>(RECENT_GAMES_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  const entries: RecentGameEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const game = sanitizeGame(item?.game);
    const playedAt = Number(item?.playedAt) || 0;
    if (game && !seen.has(game.id)) {
      seen.add(game.id);
      entries.push({ game, playedAt });
    }
  }
  return entries.sort((a, b) => b.playedAt - a.playedAt).slice(0, MAX_RECENT_GAMES);
}

export function recordRecentlyPlayed(game: CustomGame): RecentGameEntry[] {
  const current = loadRecentGames();
  const cleaned = sanitizeGame(game);
  if (!cleaned) return current;
  const next: RecentGameEntry[] = [
    { game: { ...cleaned, lastPlayed: new Date().toISOString() }, playedAt: Date.now() },
    ...current.filter((entry) => entry.game.id !== cleaned.id),
  ].slice(0, MAX_RECENT_GAMES);
  writeJsonSafe(RECENT_GAMES_STORAGE_KEY, next);
  emitLibraryUpdated();
  return next;
}

export function loadGameCollections(): GameCollection[] {
  const raw = readJsonSafe<any[]>(COLLECTIONS_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  const out: GameCollection[] = [];
  for (const item of raw.slice(0, MAX_COLLECTIONS)) {
    const id = String(item?.id || '').trim().slice(0, 80);
    const name = String(item?.name || '').trim().slice(0, 40);
    if (!id || !name) continue;
    const rawGames = Array.isArray(item?.games) ? item.games : [];
    const games: CustomGame[] = [];
    const seen = new Set<string>();
    for (const g of rawGames) {
      const clean = sanitizeGame(g);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        games.push(clean);
      }
      if (games.length >= MAX_GAMES_PER_COLLECTION) break;
    }
    out.push({ id, name, games });
  }
  return out;
}

export function saveGameCollections(collections: GameCollection[]): void {
  writeJsonSafe(COLLECTIONS_STORAGE_KEY, collections.slice(0, MAX_COLLECTIONS));
  emitLibraryUpdated();
}

export function loadLitePreset(): LiteExportPreset | null {
  const raw = readJsonSafe<any>(LITE_PRESET_STORAGE_KEY, null);
  if (!raw || typeof raw !== 'object') return null;
  const gameIds = Array.isArray(raw.gameIds)
    ? raw.gameIds.map((id: unknown) => String(id || '').trim()).filter(Boolean).slice(0, 12)
    : [];
  const trackIds = Array.isArray(raw.trackIds)
    ? raw.trackIds.map((id: unknown) => String(id || '').trim()).filter(Boolean).slice(0, 12)
    : [];
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks.map(sanitizeTrack).filter((t: MusicTrack | null): t is MusicTrack => Boolean(t)).slice(0, 12)
    : undefined;
  const customTitle = typeof raw.customTitle === 'string' ? raw.customTitle.slice(0, 60) : undefined;
  const customIcon = typeof raw.customIcon === 'string' ? raw.customIcon.slice(0, 120000) : undefined;
  if (gameIds.length === 0 && trackIds.length === 0 && !customTitle && !customIcon) {
    return null;
  }
  return {
    gameIds,
    trackIds,
    tracks,
    customTitle,
    customIcon,
    savedAt: Number(raw.savedAt) || Date.now(),
  };
}

export function saveLitePreset(preset: Omit<LiteExportPreset, 'savedAt'>): void {
  const payload: LiteExportPreset = {
    gameIds: preset.gameIds.slice(0, 12),
    trackIds: preset.trackIds.slice(0, 12),
    tracks: preset.tracks ? preset.tracks.slice(0, 12) : undefined,
    customTitle: preset.customTitle ? preset.customTitle.trim().slice(0, 60) : undefined,
    customIcon: preset.customIcon ? preset.customIcon.slice(0, 120000) : undefined,
    savedAt: Date.now(),
  };
  writeJsonSafe(LITE_PRESET_STORAGE_KEY, payload);
}

export function exportAmethystBackupJson(input: {
  customGames: CustomGame[];
  likedTracks: MusicTrack[];
  playlists: MusicPlaylist[];
}): string {
  const payload: AmethystBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    customGames: input.customGames.filter((g) => !g.isPreset),
    favorites: loadFavoriteGamesMap(),
    hidden: loadHiddenGamesMap(),
    recentGames: loadRecentGames(),
    collections: loadGameCollections(),
    likedTracks: input.likedTracks,
    playlists: input.playlists,
    litePreset: loadLitePreset(),
  };
  return JSON.stringify(payload, null, 2);
}

export function validateAndParseBackupJson(rawText: string): AmethystBackupPayload {
  if (rawText.length > 8 * 1024 * 1024) {
    throw new Error('Backup file is too large (max 8 MB).');
  }
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup format.');
  }
  if (parsed.version !== 1) {
    throw new Error('Unsupported backup version.');
  }

  const customGames = Array.isArray(parsed.customGames)
    ? parsed.customGames
        .map(sanitizeGame)
        .filter((g: CustomGame | null): g is CustomGame => Boolean(g))
        .slice(0, 200)
    : [];

  const favorites = sanitizeGameMap(parsed.favorites);
  const hidden = sanitizeGameMap(parsed.hidden);

  const recentGames: RecentGameEntry[] = [];
  if (Array.isArray(parsed.recentGames)) {
    const seen = new Set<string>();
    for (const item of parsed.recentGames) {
      const clean = sanitizeGame(item?.game);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        recentGames.push({ game: clean, playedAt: Number(item?.playedAt) || Date.now() });
      }
      if (recentGames.length >= MAX_RECENT_GAMES) break;
    }
  }

  const collections: GameCollection[] = [];
  if (Array.isArray(parsed.collections)) {
    for (const item of parsed.collections.slice(0, MAX_COLLECTIONS)) {
      const id = String(item?.id || '').trim().slice(0, 80);
      const name = String(item?.name || '').trim().slice(0, 40);
      if (!id || !name) continue;
      const games = Array.isArray(item?.games)
        ? item.games
            .map(sanitizeGame)
            .filter((g: CustomGame | null): g is CustomGame => Boolean(g))
            .slice(0, MAX_GAMES_PER_COLLECTION)
        : [];
      collections.push({ id, name, games });
    }
  }

  const likedTracks = Array.isArray(parsed.likedTracks)
    ? parsed.likedTracks
        .map(sanitizeTrack)
        .filter((t: MusicTrack | null): t is MusicTrack => Boolean(t))
        .slice(0, 300)
    : [];

  const playlists: MusicPlaylist[] = [];
  if (Array.isArray(parsed.playlists)) {
    for (const pl of parsed.playlists.slice(0, 50)) {
      const id = String(pl?.id || '').trim().slice(0, 80);
      const name = String(pl?.name || '').trim().slice(0, 60);
      if (!id || !name) continue;
      const tracks = Array.isArray(pl?.tracks)
        ? pl.tracks
            .map(sanitizeTrack)
            .filter((t: MusicTrack | null): t is MusicTrack => Boolean(t))
            .slice(0, 200)
        : [];
      playlists.push({
        id,
        name,
        tracks,
        createdAt: typeof pl?.createdAt === 'string' ? pl.createdAt : new Date().toISOString(),
      });
    }
  }

  let litePreset: LiteExportPreset | null = null;
  if (parsed.litePreset && typeof parsed.litePreset === 'object') {
    const lp = parsed.litePreset;
    litePreset = {
      gameIds: Array.isArray(lp.gameIds)
        ? lp.gameIds.map((id: unknown) => String(id || '')).filter(Boolean).slice(0, 12)
        : [],
      trackIds: Array.isArray(lp.trackIds)
        ? lp.trackIds.map((id: unknown) => String(id || '')).filter(Boolean).slice(0, 12)
        : [],
      tracks: Array.isArray(lp.tracks)
        ? lp.tracks.map(sanitizeTrack).filter((t: MusicTrack | null): t is MusicTrack => Boolean(t)).slice(0, 12)
        : undefined,
      customTitle: typeof lp.customTitle === 'string' ? lp.customTitle.slice(0, 60) : undefined,
      customIcon: typeof lp.customIcon === 'string' ? lp.customIcon.slice(0, 120000) : undefined,
      savedAt: Number(lp.savedAt) || Date.now(),
    };
  }

  return {
    version: 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    customGames,
    favorites,
    hidden,
    recentGames,
    collections,
    likedTracks,
    playlists,
    litePreset,
  };
}

export function applyImportedBackupToStorage(backup: AmethystBackupPayload): void {
  writeJsonSafe(FAVORITES_STORAGE_KEY, backup.favorites);
  writeJsonSafe(HIDDEN_STORAGE_KEY, backup.hidden);
  writeJsonSafe(RECENT_GAMES_STORAGE_KEY, backup.recentGames);
  writeJsonSafe(COLLECTIONS_STORAGE_KEY, backup.collections);
  if (backup.litePreset) {
    writeJsonSafe(LITE_PRESET_STORAGE_KEY, backup.litePreset);
  }
  emitLibraryUpdated();
}
