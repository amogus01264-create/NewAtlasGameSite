export type HomebrewPlatform = 'ALL' | 'GBA' | 'GBC' | 'GB' | 'NES';

export interface HomebrewGame {
  id: string;
  slug: string;
  title: string;
  developer: string;
  platform: 'GB' | 'GBC' | 'GBA' | 'NES';
  consoleId: 'gb' | 'gbc' | 'gba' | 'nes';
  license: string;
  description: string;
  tags: string[];
  date: string;
  filename: string;
  romUrl: string;
  thumbnailUrl: string;
}

export interface HomebrewSearchResponse {
  total: number;
  page: number;
  pageTotal: number;
  items: HomebrewGame[];
}

export async function searchHomebrewGames(options: {
  platform?: HomebrewPlatform;
  query?: string;
  page?: number;
  results?: number;
}): Promise<HomebrewSearchResponse> {
  const params = new URLSearchParams();
  if (options.platform && options.platform !== 'ALL') {
    params.set('platform', options.platform);
  }
  if (options.query?.trim()) {
    params.set('q', options.query.trim());
  }
  params.set('page', String(options.page || 1));
  params.set('results', String(options.results || 24));

  const res = await fetch(`/api/homebrew/search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`Could not load free game browser (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as HomebrewSearchResponse;
  if (!data || !Array.isArray(data.items)) {
    throw new Error('Unexpected response from game browser.');
  }
  return data;
}
