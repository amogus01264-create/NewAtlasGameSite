import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  limit,
  query,
  increment,
  orderBy,
} from 'firebase/firestore';
import { db } from './firebase';
import { CustomGame, GameProgressRecord } from '../types';
import {
  GameCollection,
  RecentGameEntry,
  loadFavoriteGamesMap,
  loadHiddenGamesMap,
  loadRecentGames,
  loadGameCollections,
  saveFavoriteGamesMap,
  saveHiddenGamesMap,
  saveGameCollections,
  RECENT_GAMES_STORAGE_KEY,
  emitLibraryUpdated,
} from './qolService';
import { safeLocalStorage, atlasStorage } from './storageService';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  username?: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: username ? username.trim().toLowerCase() : null,
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const MAX_SAVE_DATA_CHARS = 180_000;
const MAX_PROGRESS_NOTE_CHARS = 1_000;
const MAX_PROGRESS_LABEL_CHARS = 80;
const MAX_LIBRARY_MAP_ITEMS = 120;
const MAX_RECENT_SYNC = 12;
const MAX_COLLECTIONS_SYNC = 24;

/**
 * Deterministic Firestore-safe doc ID matching ^[a-zA-Z0-9_\-\.]+$ (<= 120 chars).
 * Must stay identical to the helper embedded inside exported amethyst-lite.html files.
 */
export function toSafeGameDocId(rawId: string): string {
  const input = String(rawId || 'game').trim() || 'game';
  const cleaned = input.replace(/[^a-zA-Z0-9_.\-]/g, '_').replace(/_+/g, '_');
  if (cleaned === input && cleaned.length <= 120) {
    return cleaned;
  }
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36);
  const base = cleaned.slice(0, Math.max(1, 120 - suffix.length - 1));
  return `${base}_${suffix}`;
}

function compactGameForCloud(game: CustomGame): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: String(game.id || '').slice(0, 140),
    title: String(game.title || 'Game').slice(0, 160),
    url: String(game.url || '').slice(0, 1000),
    thumbnail: String(game.thumbnail || '').slice(0, 1000),
    genre: String(game.genre || 'Arcade').slice(0, 40),
    description: String(game.description || '').slice(0, 240),
    addedAt: typeof game.addedAt === 'string' ? game.addedAt.slice(0, 64) : new Date().toISOString(),
    playedCount: Math.max(0, Math.min(1_000_000, Math.round(Number(game.playedCount) || 0))),
    favorite: Boolean(game.favorite),
    launchMode: game.launchMode === 'proxy' ? 'proxy' : 'direct',
    isPreset: Boolean(game.isPreset),
  };
  if (game.lastPlayed) out.lastPlayed = String(game.lastPlayed).slice(0, 64);
  if (game.proxyPath) out.proxyPath = String(game.proxyPath).slice(0, 500);
  if (game.source) out.source = String(game.source).slice(0, 40);
  if (game.sourceName) out.sourceName = String(game.sourceName).slice(0, 60);
  if (game.fallbackThumbnail) out.fallbackThumbnail = String(game.fallbackThumbnail).slice(0, 1000);
  return out;
}

/**
 * Best-effort snapshot of localStorage inside a same-origin game iframe.
 * Returns null cleanly for cross-origin iframes (blocked by browser Same-Origin Policy).
 */
export function captureSameOriginIframeStorage(
  iframe: HTMLIFrameElement | null
): { data: Record<string, string>; serialized: string; keyCount: number } | null {
  if (!iframe) return null;
  try {
    const win = iframe.contentWindow;
    if (!win) return null;
    const storage = win.localStorage;
    if (!storage) return null;

    const snapshot: Record<string, string> = {};
    let totalSize = 2; // {}
    let keyCount = 0;

    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key) continue;
      // Avoid grabbing Amethyst's own keys if sharing origin
      if (
        key.startsWith('atlas_') ||
        key.startsWith('amethyst_') ||
        key.startsWith('firebase:')
      ) {
        continue;
      }
      const val = storage.getItem(key);
      if (val === null) continue;
      const entryCost = key.length + val.length + 8;
      if (totalSize + entryCost > MAX_SAVE_DATA_CHARS) {
        continue;
      }
      snapshot[key] = val;
      totalSize += entryCost;
      keyCount++;
    }

    if (keyCount === 0) {
      return { data: {}, serialized: '{}', keyCount: 0 };
    }
    const serialized = JSON.stringify(snapshot);
    if (serialized.length > MAX_SAVE_DATA_CHARS) {
      return null;
    }
    return { data: snapshot, serialized, keyCount };
  } catch {
    return null;
  }
}

export function isIframeSameOrigin(iframe: HTMLIFrameElement | null): boolean {
  if (!iframe) return false;
  try {
    const win = iframe.contentWindow;
    if (!win) return false;
    // Accessing localStorage throws SecurityError on cross-origin iframes
    void win.localStorage.length;
    return true;
  } catch {
    return false;
  }
}

export function restoreSameOriginIframeStorage(
  iframe: HTMLIFrameElement | null,
  saveDataJson: string
): { restored: boolean; keyCount: number; error?: string } {
  if (!iframe || !saveDataJson) {
    return { restored: false, keyCount: 0, error: 'No saved browser data available.' };
  }
  try {
    const parsed = JSON.parse(saveDataJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { restored: false, keyCount: 0, error: 'Invalid save snapshot format.' };
    }
    const win = iframe.contentWindow;
    if (!win) return { restored: false, keyCount: 0, error: 'Game frame is not ready yet.' };
    const storage = win.localStorage;
    let keyCount = 0;
    for (const [k, v] of Object.entries(parsed)) {
      if (
        !k ||
        k.startsWith('atlas_') ||
        k.startsWith('amethyst_') ||
        k.startsWith('firebase:')
      ) {
        continue;
      }
      if (typeof v === 'string') {
        storage.setItem(k, v);
        keyCount++;
      }
    }
    return { restored: true, keyCount };
  } catch {
    return {
      restored: false,
      keyCount: 0,
      error: 'External cross-origin games block browser save injection.',
    };
  }
}

export async function getGameProgressForGame(
  username: string,
  gameId: string
): Promise<GameProgressRecord | null> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || !gameId) return null;
  const docId = toSafeGameDocId(gameId);
  const path = `accounts/${cleanUser}/gameProgress/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'accounts', cleanUser, 'gameProgress', docId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      gameId: String(d.gameId || gameId),
      docId,
      title: String(d.title || 'Game'),
      playedCount: Math.max(0, Number(d.playedCount) || 0),
      lastPlayed: typeof d.lastPlayed === 'string' ? d.lastPlayed : undefined,
      progressLabel: typeof d.progressLabel === 'string' ? d.progressLabel : undefined,
      note: typeof d.note === 'string' ? d.note : undefined,
      saveData: typeof d.saveData === 'string' ? d.saveData : undefined,
      updatedAt: String(d.updatedAt || new Date().toISOString()),
    };
  } catch (err) {
    console.warn('getGameProgressForGame failed:', path, err);
    return null;
  }
}

export async function loadAllGameProgressForUser(
  username: string
): Promise<GameProgressRecord[]> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) return [];
  const path = `accounts/${cleanUser}/gameProgress`;
  try {
    const q = query(collection(db, 'accounts', cleanUser, 'gameProgress'), limit(100));
    const snap = await getDocs(q);
    const out: GameProgressRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      out.push({
        gameId: String(d.gameId || docSnap.id),
        docId: docSnap.id,
        title: String(d.title || 'Game'),
        playedCount: Math.max(0, Number(d.playedCount) || 0),
        lastPlayed: typeof d.lastPlayed === 'string' ? d.lastPlayed : undefined,
        progressLabel: typeof d.progressLabel === 'string' ? d.progressLabel : undefined,
        note: typeof d.note === 'string' ? d.note : undefined,
        saveData: typeof d.saveData === 'string' ? d.saveData : undefined,
        updatedAt: String(d.updatedAt || new Date().toISOString()),
      });
    });
    return out;
  } catch (err) {
    console.warn('loadAllGameProgressForUser failed:', path, err);
    return [];
  }
}

export async function recordGamePlayOnAccount(
  username: string,
  game: CustomGame
): Promise<void> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || !game?.id) return;
  const docId = toSafeGameDocId(game.id);
  const path = `accounts/${cleanUser}/gameProgress/${docId}`;
  const nowIso = new Date().toISOString();
  try {
    const ref = doc(db, 'accounts', cleanUser, 'gameProgress', docId);
    const existingSnap = await getDoc(ref).catch(() => null);
    const existingData = existingSnap?.exists() ? existingSnap.data() : null;
    const prevCount = existingData ? Math.max(0, Number(existingData.playedCount) || 0) : 0;

    const payload: Record<string, unknown> = {
      gameId: String(game.id).slice(0, 160),
      title: String(game.title || 'Game').slice(0, 160),
      playedCount: Math.min(1_000_000, prevCount + 1),
      lastPlayed: nowIso,
      updatedAt: nowIso,
    };
    if (existingData?.progressLabel) {
      payload.progressLabel = String(existingData.progressLabel).slice(0, MAX_PROGRESS_LABEL_CHARS);
    }
    if (existingData?.note) {
      payload.note = String(existingData.note).slice(0, MAX_PROGRESS_NOTE_CHARS);
    }
    if (existingData?.saveData) {
      payload.saveData = String(existingData.saveData).slice(0, MAX_SAVE_DATA_CHARS);
    }
    await setDoc(ref, payload);
  } catch (err) {
    console.warn('recordGamePlayOnAccount skipped:', path, err);
  }
}

export async function saveGameProgressCheckpoint(
  username: string,
  game: CustomGame,
  input: {
    progressLabel?: string;
    note?: string;
    saveData?: string | null;
  }
): Promise<GameProgressRecord> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) {
    throw new Error('Sign in required to save game progress.');
  }
  const docId = toSafeGameDocId(game.id);
  const path = `accounts/${cleanUser}/gameProgress/${docId}`;
  const nowIso = new Date().toISOString();

  try {
    const ref = doc(db, 'accounts', cleanUser, 'gameProgress', docId);
    const existingSnap = await getDoc(ref).catch(() => null);
    const existingData = existingSnap?.exists() ? existingSnap.data() : null;
    const prevCount = existingData ? Math.max(1, Number(existingData.playedCount) || 0) : Math.max(1, game.playedCount || 1);

    const payload: Record<string, unknown> = {
      gameId: String(game.id).slice(0, 160),
      title: String(game.title || 'Game').slice(0, 160),
      playedCount: Math.min(1_000_000, prevCount),
      lastPlayed: typeof existingData?.lastPlayed === 'string' ? existingData.lastPlayed : nowIso,
      updatedAt: nowIso,
    };

    const cleanLabel = (input.progressLabel ?? existingData?.progressLabel ?? '').toString().trim().slice(0, MAX_PROGRESS_LABEL_CHARS);
    const cleanNote = (input.note ?? existingData?.note ?? '').toString().trim().slice(0, MAX_PROGRESS_NOTE_CHARS);
    if (cleanLabel) payload.progressLabel = cleanLabel;
    if (cleanNote) payload.note = cleanNote;

    if (typeof input.saveData === 'string' && input.saveData.length > 0 && input.saveData.length <= MAX_SAVE_DATA_CHARS) {
      payload.saveData = input.saveData;
    } else if (typeof existingData?.saveData === 'string' && existingData.saveData.length <= MAX_SAVE_DATA_CHARS) {
      payload.saveData = existingData.saveData;
    }

    await setDoc(ref, payload);

    return {
      gameId: String(payload.gameId),
      docId,
      title: String(payload.title),
      playedCount: Number(payload.playedCount),
      lastPlayed: String(payload.lastPlayed),
      progressLabel: typeof payload.progressLabel === 'string' ? payload.progressLabel : undefined,
      note: typeof payload.note === 'string' ? payload.note : undefined,
      saveData: typeof payload.saveData === 'string' ? payload.saveData : undefined,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path, cleanUser);
  }
}

export async function syncAccountLibraryToCloud(username: string): Promise<void> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) return;
  const path = `accounts/${cleanUser}/library/state`;

  const favEntries = Object.entries(loadFavoriteGamesMap()).slice(0, MAX_LIBRARY_MAP_ITEMS);
  const favorites: Record<string, Record<string, unknown>> = {};
  for (const [k, g] of favEntries) {
    const safeKey = toSafeGameDocId(k);
    favorites[safeKey] = compactGameForCloud(g);
  }

  const hiddenEntries = Object.entries(loadHiddenGamesMap()).slice(0, MAX_LIBRARY_MAP_ITEMS);
  const hidden: Record<string, Record<string, unknown>> = {};
  for (const [k, g] of hiddenEntries) {
    const safeKey = toSafeGameDocId(k);
    hidden[safeKey] = compactGameForCloud(g);
  }

  const recentGames = loadRecentGames()
    .slice(0, MAX_RECENT_SYNC)
    .map((entry) => ({
      playedAt: Number(entry.playedAt) || Date.now(),
      game: compactGameForCloud(entry.game),
    }));

  const collections = loadGameCollections()
    .slice(0, MAX_COLLECTIONS_SYNC)
    .map((col) => ({
      id: String(col.id || '').slice(0, 80),
      name: String(col.name || 'Folder').slice(0, 40),
      games: col.games.slice(0, 40).map(compactGameForCloud),
    }));

  const payload = {
    favorites,
    hidden,
    recentGames,
    collections,
    updatedAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'accounts', cleanUser, 'library', 'state'), payload);
  } catch (err) {
    console.warn('syncAccountLibraryToCloud skipped:', path, err);
  }
}

export async function loadAndMergeAccountLibraryFromCloud(
  username: string
): Promise<{
  recentGames: RecentGameEntry[];
  merged: boolean;
}> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) {
    return { recentGames: loadRecentGames(), merged: false };
  }
  const path = `accounts/${cleanUser}/library/state`;
  try {
    const snap = await getDoc(doc(db, 'accounts', cleanUser, 'library', 'state'));
    if (!snap.exists()) {
      return { recentGames: loadRecentGames(), merged: false };
    }
    const data = snap.data();

    // Merge Favorites (keyed by original game.id)
    const localFavs = loadFavoriteGamesMap();
    const cloudFavs = (data.favorites && typeof data.favorites === 'object') ? data.favorites : {};
    let favChanged = false;
    for (const val of Object.values(cloudFavs) as any[]) {
      if (val && typeof val === 'object' && val.id && val.title && !localFavs[val.id]) {
        localFavs[val.id] = val as CustomGame;
        favChanged = true;
      }
    }
    if (favChanged) {
      saveFavoriteGamesMap(localFavs);
    }

    // Merge Hidden
    const localHidden = loadHiddenGamesMap();
    const cloudHidden = (data.hidden && typeof data.hidden === 'object') ? data.hidden : {};
    let hiddenChanged = false;
    for (const val of Object.values(cloudHidden) as any[]) {
      if (val && typeof val === 'object' && val.id && val.title && !localHidden[val.id]) {
        localHidden[val.id] = val as CustomGame;
        hiddenChanged = true;
      }
    }
    if (hiddenChanged) {
      saveHiddenGamesMap(localHidden);
    }

    // Merge Collections
    const localCols = loadGameCollections();
    const colMap = new Map<string, GameCollection>();
    for (const c of localCols) colMap.set(c.id, c);
    let colChanged = false;
    if (Array.isArray(data.collections)) {
      for (const rawCol of data.collections as any[]) {
        if (!rawCol?.id || !rawCol?.name) continue;
        if (!colMap.has(rawCol.id)) {
          colMap.set(rawCol.id, {
            id: String(rawCol.id).slice(0, 80),
            name: String(rawCol.name).slice(0, 40),
            games: Array.isArray(rawCol.games) ? rawCol.games.slice(0, 120) : [],
          });
          colChanged = true;
        }
      }
    }
    if (colChanged) {
      saveGameCollections(Array.from(colMap.values()));
    }

    // Merge Recents
    const localRecents = loadRecentGames();
    const recentById = new Map<string, RecentGameEntry>();
    for (const entry of localRecents) recentById.set(entry.game.id, entry);
    if (Array.isArray(data.recentGames)) {
      for (const entry of data.recentGames as any[]) {
        const g = entry?.game;
        const playedAt = Number(entry?.playedAt) || 0;
        if (g?.id && g?.title && g?.url) {
          const prev = recentById.get(g.id);
          if (!prev || playedAt > prev.playedAt) {
            recentById.set(g.id, { game: g as CustomGame, playedAt });
          }
        }
      }
    }
    const mergedRecents = Array.from(recentById.values())
      .sort((a, b) => b.playedAt - a.playedAt)
      .slice(0, MAX_RECENT_SYNC);

    try {
      const serialized = JSON.stringify(mergedRecents);
      if (serialized.length < 48000) {
        safeLocalStorage.setItem(RECENT_GAMES_STORAGE_KEY, serialized);
      } else {
        atlasStorage.setItemSync(RECENT_GAMES_STORAGE_KEY, serialized);
      }
    } catch {
      // ignore
    }

    emitLibraryUpdated();
    return { recentGames: mergedRecents, merged: true };
  } catch (err) {
    console.warn('loadAndMergeAccountLibraryFromCloud failed:', path, err);
    return { recentGames: loadRecentGames(), merged: false };
  }
}

export async function deleteAccountProgressAndLibrary(username: string): Promise<void> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) return;
  try {
    const q = query(collection(db, 'accounts', cleanUser, 'gameProgress'), limit(100));
    const snap = await getDocs(q).catch(() => null);
    if (snap) {
      for (const d of snap.docs) {
        await deleteDoc(d.ref).catch(() => null);
      }
    }
    await deleteDoc(doc(db, 'accounts', cleanUser, 'library', 'state')).catch(() => null);
  } catch {
    // ignore cleanup errors
  }
}

function isShareableUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 1000 &&
    (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/'))
  );
}

function sanitizeRemoteThumbnail(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed === '') return '';
  if (
    trimmed.length <= 1000 &&
    (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/'))
  ) {
    return trimmed;
  }
  return null;
}

/**
 * Atomically increments the site-wide play counter for a shareable game in /gameStats/{docId}.
 * Works for both signed-in accounts and guests so Featured reflects total site plays.
 */
export async function recordGlobalGamePlay(game: CustomGame): Promise<void> {
  if (!game?.id || !game?.title) return;
  if (!isShareableUrl(game.url)) return;

  const docId = toSafeGameDocId(game.id);
  const path = `gameStats/${docId}`;
  const nowIso = new Date().toISOString();

  const payload: Record<string, unknown> = {
    gameId: String(game.id).slice(0, 160),
    title: String(game.title).slice(0, 160),
    url: game.url.trim().slice(0, 1000),
    playCount: increment(1),
    lastPlayedAt: nowIso,
  };

  const thumb = sanitizeRemoteThumbnail(game.thumbnail);
  if (thumb !== null) payload.thumbnail = thumb;

  const fallbackThumb = sanitizeRemoteThumbnail(game.fallbackThumbnail);
  if (fallbackThumb) payload.fallbackThumbnail = fallbackThumb;

  if (game.proxyPath && typeof game.proxyPath === 'string') {
    payload.proxyPath = game.proxyPath.slice(0, 500);
  }
  if (game.genre && typeof game.genre === 'string') {
    payload.genre = game.genre.slice(0, 40);
  }
  if (game.source && typeof game.source === 'string') {
    payload.source = game.source.slice(0, 40);
  }
  if (game.sourceName && typeof game.sourceName === 'string') {
    payload.sourceName = game.sourceName.slice(0, 60);
  }
  if (game.launchMode === 'direct' || game.launchMode === 'proxy') {
    payload.launchMode = game.launchMode;
  }
  if (typeof game.isPreset === 'boolean') {
    payload.isPreset = game.isPreset;
  }

  try {
    await setDoc(doc(db, 'gameStats', docId), payload, { merge: true });
  } catch (err) {
    console.warn('recordGlobalGamePlay skipped:', path, err);
  }
}

/**
 * One-time bounded query loading the top most-played games across the entire site.
 */
export async function loadMostPlayedGames(maxCount = 6): Promise<CustomGame[]> {
  const safeLimit = Math.max(1, Math.min(25, Math.floor(maxCount)));
  const path = 'gameStats';
  try {
    const q = query(
      collection(db, 'gameStats'),
      orderBy('playCount', 'desc'),
      limit(safeLimit)
    );
    const snap = await getDocs(q);
    const out: CustomGame[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || !isShareableUrl(d.url) || !d.title) return;
      out.push({
        id: String(d.gameId || docSnap.id),
        title: String(d.title),
        url: String(d.url),
        proxyPath: typeof d.proxyPath === 'string' ? d.proxyPath : undefined,
        thumbnail: typeof d.thumbnail === 'string' ? d.thumbnail : '',
        fallbackThumbnail: typeof d.fallbackThumbnail === 'string' ? d.fallbackThumbnail : undefined,
        genre: typeof d.genre === 'string' ? (d.genre as CustomGame['genre']) : 'Arcade',
        description: '',
        addedAt: typeof d.lastPlayedAt === 'string' ? d.lastPlayedAt : new Date().toISOString(),
        playedCount: Math.max(0, Math.round(Number(d.playCount) || 0)),
        lastPlayed: typeof d.lastPlayedAt === 'string' ? d.lastPlayedAt : undefined,
        favorite: false,
        launchMode: d.launchMode === 'proxy' ? 'proxy' : 'direct',
        isPreset: Boolean(d.isPreset),
        source: typeof d.source === 'string' ? (d.source as CustomGame['source']) : undefined,
        sourceName: typeof d.sourceName === 'string' ? d.sourceName : undefined,
      });
    });
    return out;
  } catch (err) {
    console.warn('loadMostPlayedGames failed:', path, err);
    return [];
  }
}
