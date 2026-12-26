import {
  CatalogSourceId,
  CatalogSourceSummary,
  CustomGame,
  UnifiedCatalogItem,
} from '../types';

export interface AllCatalogsResponse {
  total: number;
  updatedAt: number;
  sources: CatalogSourceSummary[];
  items: UnifiedCatalogItem[];
}

export const SOURCE_DISPLAY_NAMES: Record<string, string> = {
  truffled: 'Truffled',
  gnmath: 'GN-Math',
  selenite: 'Selenite',
  '3kh0': '3kh0',
  preset: 'Amethyst',
  custom: 'Custom',
};

let cachedCatalogResponse: AllCatalogsResponse | null = null;
const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;

export async function fetchAllGameCatalogs(
  forceRefresh = false
): Promise<AllCatalogsResponse> {
  if (
    !forceRefresh &&
    cachedCatalogResponse &&
    Date.now() - cachedCatalogResponse.updatedAt < CLIENT_CACHE_TTL_MS
  ) {
    return cachedCatalogResponse;
  }

  const res = await fetch(`/api/catalog/all${forceRefresh ? '?refresh=1' : ''}`, {
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch game catalogs (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as AllCatalogsResponse;
  if (!data || !Array.isArray(data.items)) {
    throw new Error('Unexpected response from game catalog service.');
  }

  cachedCatalogResponse = {
    total: data.total,
    updatedAt: Date.now(),
    sources: Array.isArray(data.sources) ? data.sources : [],
    items: data.items,
  };
  return cachedCatalogResponse;
}

export function catalogItemToCustomGame(item: UnifiedCatalogItem): CustomGame {
  const sourceLabel = item.sourceName || SOURCE_DISPLAY_NAMES[item.source] || item.source;
  const kind = item.isWebport
    ? 'Webport'
    : item.frameType === 'unity'
      ? 'Unity WebGL'
      : item.isExternal
        ? 'Proxied Game'
        : 'HTML5 Game';

  return {
    id: item.id,
    title: item.name,
    originalTitle: item.name,
    url: item.url,
    proxyPath: item.proxyPath,
    thumbnail: item.thumbnailProxyUrl || item.thumbnail || '',
    fallbackThumbnail: item.thumbnail || '',
    genre: item.genre || 'Arcade',
    description: `${kind} from ${sourceLabel}. Ready to play directly in Amethyst.`,
    addedAt: new Date().toISOString(),
    playedCount: 0,
    favorite: false,
    launchMode: item.launchMode,
    source: item.source,
    sourceName: sourceLabel,
    isWebport: item.isWebport,
    frameType: item.frameType,
    popular: item.popular,
  };
}

export function stripEditionSuffix(title: string): string {
  return title
    .replace(/\s*,\s*webport\b/gi, '')
    .replace(/\s*\(\s*webport\s*\)/gi, '')
    .replace(/\s+\bwebport\b/gi, '')
    .replace(/\s*\(\s*unblocked\s*\)/gi, '')
    .replace(/\s+\bunblocked\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalGameKey(title: string): string {
  let s = stripEditionSuffix(title || '').toLowerCase();
  // Normalize common spelling variants & joined titles so cross-site duplicates match reliably
  s = s
    .replace(/^the\s+/i, '')
    .replace(/\bissac\b/g, 'isaac')
    .replace(/\bsubwaysurfers\b/g, 'subway surfers')
    .replace(/\bgeometrydash\b/g, 'geometry dash')
    .replace(/\bretrobowl\b/g, 'retro bowl')
    .replace(/\bdrivemad\b/g, 'drive mad')
    .replace(/\bbasketrandom\b/g, 'basket random')
    .replace(/\b1v1\.?lol\b/g, '1v1 lol')
    .replace(/\bfive nights at freddy'?s\b/g, 'fnaf')
    .replace(/&/g, ' and ')
    .replace(/\b(html5|webgl|online)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function getGameCodeIdentity(game: CustomGame): string {
  // Normalize underlying code URL so identical files from the same host/path collapse to 1
  const raw = (game.url || '').trim().toLowerCase();
  if (!raw) return game.id;
  if (raw.startsWith('/assets/')) return `local:${raw}`;
  try {
    const parsed = new URL(raw, window.location.origin);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/index\.html$/, '/');
  } catch {
    return raw;
  }
}

function getGameSourceLabel(game: CustomGame): string {
  if (game.sourceName) return game.sourceName;
  if (game.source && SOURCE_DISPLAY_NAMES[game.source]) {
    return SOURCE_DISPLAY_NAMES[game.source];
  }
  if (game.isPreset) return 'Amethyst';
  return 'Custom';
}

const SOURCE_PRIORITY: Record<string, number> = {
  preset: 0,
  custom: 1,
  truffled: 2,
  selenite: 3,
  '3kh0': 4,
  gnmath: 5,
};

function getCandidateRank(game: CustomGame): number {
  const isLocal = game.isPreset || game.source === 'preset' || game.source === 'custom';
  const localScore = isLocal ? 0 : 1000;
  const directScore = game.launchMode === 'direct' ? 0 : 100;
  const thumbScore = game.thumbnail ? 0 : 20;
  const popularScore = game.popular ? 0 : 10;
  const sourceScore = SOURCE_PRIORITY[game.source || ''] ?? 9;
  return localScore + directScore + thumbScore + popularScore + sourceScore;
}

/**
 * Builds the deduplicated "All Games" list:
 * - Removes both exact URL/code duplicates and duplicate titles across sites.
 * - Keeps only one clean copy of each game (preferring local presets/custom,
 *   direct-launch builds, entries with cover art, and popular picks).
 * - Individual site tabs still display every game hosted on that site.
 */
export function buildDeduplicatedAllGames(
  localGames: CustomGame[],
  catalogItems: UnifiedCatalogItem[]
): CustomGame[] {
  const convertedCatalog = catalogItems.map(catalogItemToCustomGame);
  const allCandidates: CustomGame[] = [
    ...localGames.map((g) => ({
      ...g,
      originalTitle: g.originalTitle || g.title,
      source: g.source || (g.isPreset ? 'preset' : 'custom'),
      sourceName: getGameSourceLabel(g),
    })),
    ...convertedCatalog,
  ];

  // Step 1: Remove exact code/URL duplicates (preferring local/preset entries first)
  const byCode = new Set<string>();
  const uniqueCodeGames: CustomGame[] = [];
  for (const game of allCandidates) {
    const codeKey = getGameCodeIdentity(game);
    if (byCode.has(codeKey)) continue;
    byCode.add(codeKey);
    uniqueCodeGames.push(game);
  }

  // Step 2: Collapse all duplicate titles across sites into the single best entry
  const byTitle = new Map<string, CustomGame>();
  for (const game of uniqueCodeGames) {
    const key = canonicalGameKey(game.originalTitle || game.title) || game.id;
    const existing = byTitle.get(key);
    if (!existing || getCandidateRank(game) < getCandidateRank(existing)) {
      byTitle.set(key, game);
    }
  }

  const result = Array.from(byTitle.values());

  // Sort: Presets/Custom first, then popular games, then alphabetical
  return result.sort((a, b) => {
    const aLocal = a.isPreset || a.source === 'custom' || a.source === 'preset' ? 0 : 1;
    const bLocal = b.isPreset || b.source === 'custom' || b.source === 'preset' ? 0 : 1;
    if (aLocal !== bLocal) return aLocal - bLocal;
    if (Boolean(a.popular) !== Boolean(b.popular)) return a.popular ? -1 : 1;
    if ((a.playedCount || 0) !== (b.playedCount || 0)) {
      return (b.playedCount || 0) - (a.playedCount || 0);
    }
    return a.title.localeCompare(b.title);
  });
}

export function getGamesForSource(
  sourceId: CatalogSourceId,
  catalogItems: UnifiedCatalogItem[]
): CustomGame[] {
  return catalogItems
    .filter((item) => item.source === sourceId)
    .map(catalogItemToCustomGame)
    .sort((a, b) => {
      if (Boolean(a.popular) !== Boolean(b.popular)) return a.popular ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
}
