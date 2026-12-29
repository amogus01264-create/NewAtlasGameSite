import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import { Readable } from 'stream';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  // Allow null-origin data: URLs to load compiled assets, media, and public APIs
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // API: Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // High-Capacity Server-Side Storage Registry for Streams and Users
  interface ServerStream {
    id: string;
    streamer: string;
    streamerPic: string;
    title: string;
    gameTitle: string;
    visibility: 'public' | 'friends';
    status: 'live' | 'ended';
    startedAt: string;
    viewerCount: number;
    previewFrame?: string;
    lastPing?: number;
  }

  const serverStreamsMap = new Map<string, ServerStream>();

  // Cleanup stale streams after 30 seconds of inactivity
  setInterval(() => {
    const now = Date.now();
    for (const [id, s] of serverStreamsMap.entries()) {
      if (s.lastPing && now - s.lastPing > 30000 && s.status === 'live') {
        s.status = 'ended';
      }
    }
  }, 10000);

  // API: Get high-capacity active streams
  app.get('/api/storage/streams', (_req, res) => {
    const active = Array.from(serverStreamsMap.values()).filter((s) => s.status === 'live');
    res.json(active);
  });

  // API: Register or update stream on server
  app.post('/api/storage/streams', (req, res) => {
    const stream = req.body as ServerStream;
    if (!stream || !stream.id) {
      return res.status(400).json({ error: 'Missing stream id' });
    }
    stream.lastPing = Date.now();
    serverStreamsMap.set(stream.id, stream);
    res.json({ success: true, stream });
  });

  // API: Update live preview snapshot
  app.post('/api/storage/streams/:id/snapshot', (req, res) => {
    const { id } = req.params;
    const { previewFrame } = req.body;
    const s = serverStreamsMap.get(id);
    if (s) {
      s.previewFrame = previewFrame;
      s.lastPing = Date.now();
    }
    res.json({ success: true });
  });

  // API: End stream on server (DELETE and POST for navigator.sendBeacon)
  const handleEndStream = (req: express.Request, res: express.Response) => {
    const { id } = req.params;
    const s = serverStreamsMap.get(id);
    if (s) {
      s.status = 'ended';
      // Auto-prune ended stream from memory after 30 seconds
      setTimeout(() => serverStreamsMap.delete(id), 30000);
    }
    res.json({ success: true });
  };
  app.delete('/api/storage/streams/:id', handleEndStream);
  app.post('/api/storage/streams/:id/end', handleEndStream);

  // API: Stream keep-alive ping
  app.post('/api/storage/streams/:id/ping', (req, res) => {
    const { id } = req.params;
    const s = serverStreamsMap.get(id);
    if (s) {
      s.lastPing = Date.now();
    }
    res.json({ success: true, timestamp: Date.now() });
  });

  // Server-side stream chat store
  interface ServerChatMessage {
    id: string;
    streamId: string;
    sender: string;
    senderPic?: string;
    text: string;
    timestamp: string;
  }
  const serverStreamMessagesMap = new Map<string, ServerChatMessage[]>();

  // API: Get stream chat messages
  app.get('/api/storage/streams/:id/messages', (req, res) => {
    const { id } = req.params;
    const msgs = serverStreamMessagesMap.get(id) || [];
    res.json(msgs);
  });

  // API: Post stream chat message
  app.post('/api/storage/streams/:id/messages', (req, res) => {
    const { id } = req.params;
    const msg = req.body as ServerChatMessage;
    if (!msg || !msg.text) {
      return res.status(400).json({ error: 'Invalid message' });
    }
    const current = serverStreamMessagesMap.get(id) || [];
    current.push(msg);
    // Keep only last 200 messages
    if (current.length > 200) {
      current.splice(0, current.length - 200);
    }
    serverStreamMessagesMap.set(id, current);
    res.json({ success: true, message: msg });
  });

  // API: Storage capacity & health status
  app.get('/api/storage/health', (_req, res) => {
    res.json({
      status: 'ok',
      activeStreams: Array.from(serverStreamsMap.values()).filter((s) => s.status === 'live').length,
      memoryUsage: process.memoryUsage(),
      timestamp: new Date().toISOString(),
    });
  });

  // Load Firebase client config once for beacon presence fallback
  let firebaseAppletCfg: { projectId?: string; firestoreDatabaseId?: string; apiKey?: string } | null = null;
  try {
    const cfgRaw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    firebaseAppletCfg = JSON.parse(cfgRaw);
  } catch {
    firebaseAppletCfg = null;
  }

  // API: Beacon endpoint for marking a user offline when closing/navigating away from Atlas
  app.post('/api/presence/offline', express.text({ type: '*/*', limit: '16kb' }), async (req, res) => {
    try {
      let body: any = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          body = null;
        }
      }
      const rawUsername = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
      if (!rawUsername || !/^[a-z0-9_-]{3,32}$/.test(rawUsername)) {
        return res.status(400).json({ error: 'Invalid username' });
      }

      if (firebaseAppletCfg?.projectId && firebaseAppletCfg?.apiKey) {
        const dbId = firebaseAppletCfg.firestoreDatabaseId || '(default)';
        const endpoint =
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseAppletCfg.projectId)}` +
          `/databases/${encodeURIComponent(dbId)}/documents/accounts/${encodeURIComponent(rawUsername)}` +
          `?updateMask.fieldPaths=presenceStatus&updateMask.fieldPaths=currentGame&key=${encodeURIComponent(firebaseAppletCfg.apiKey)}`;

        await fetch(endpoint, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              presenceStatus: { stringValue: 'offline' },
              currentGame: { stringValue: '' },
            },
          }),
        }).catch(() => null);
      }

      res.json({ success: true });
    } catch {
      res.status(200).json({ success: false });
    }
  });

  // API: Lightweight CORS-enabled reachability probe used by exported amethyst-lite.html
  // Exported files only show a Sign In prompt when this endpoint confirms the main site is reachable.
  app.options('/api/lite/ping', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
  });

  app.get('/api/lite/ping', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, sync: true, service: 'amethyst' });
  });

  // API: Test whether a URL has X-Frame-Options or frame-ancestors CSP
  app.get('/api/check-frameable', async (req, res) => {
    const targetUrl = req.query.url as string;
    if (!targetUrl) {
      return res.status(400).json({ error: 'Missing url parameter' });
    }

    try {
      const response = await fetch(targetUrl, {
        method: 'HEAD',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      });

      const xfo = response.headers.get('x-frame-options');
      const csp = response.headers.get('content-security-policy') || '';
      const hasFrameAncestors = csp.includes('frame-ancestors');

      const isRestricted = !!xfo || hasFrameAncestors;

      res.json({
        url: targetUrl,
        isFrameable: !isRestricted,
        xfo: xfo || null,
        hasFrameAncestors,
        suggestedMode: isRestricted ? 'proxy' : 'direct',
      });
    } catch {
      // If HEAD fails, fallback to suggesting proxy
      res.json({
        url: targetUrl,
        isFrameable: false,
        suggestedMode: 'proxy',
      });
    }
  });

  // API: High-Performance Reverse Proxy with Streaming & Caching
  app.get('/api/proxy', async (req, res) => {
    const targetUrl = req.query.url as string;
    if (!targetUrl || typeof targetUrl !== 'string') {
      return res.status(400).send('Invalid or missing target URL.');
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(targetUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return res.status(400).send('Only HTTP and HTTPS URLs are supported.');
      }
    } catch {
      return res.status(400).send('Malformed target URL.');
    }

    try {
      const abortController = new AbortController();
      const timeoutId = setTimeout(() => abortController.abort(), 12000);

      const upstreamRes = await fetch(targetUrl, {
        signal: abortController.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timeoutId);

      const contentType = upstreamRes.headers.get('content-type') || 'text/html';

      // Remove framing restrictions
      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Content-Type', contentType);

      // Pass along performance & range headers if present
      const contentLength = upstreamRes.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const etag = upstreamRes.headers.get('etag');
      if (etag) res.setHeader('ETag', etag);
      res.setHeader('Accept-Ranges', 'bytes');

      if (contentType.includes('text/html')) {
        // Cache HTML for 30 minutes, allowing background revalidation
        res.setHeader('Cache-Control', 'public, max-age=1800, stale-while-revalidate=86400');
        let html = await upstreamRes.text();

        // Inject <base href="..."> into <head> so relative links, images, styles, and scripts load from the origin
        const baseTag = `<base href="${targetUrl}">`;
        // Inject anti-framebuster patch
        const frameBusterPatch = `
          <script>
            try {
              if (window.top !== window.self) {
                window.onbeforeunload = null;
              }
            } catch(e) {}
          </script>
        `;

        if (html.includes('<head>')) {
          html = html.replace('<head>', `<head>${baseTag}${frameBusterPatch}`);
        } else if (html.includes('<HEAD>')) {
          html = html.replace('<HEAD>', `<HEAD>${baseTag}${frameBusterPatch}`);
        } else {
          html = `${baseTag}${frameBusterPatch}${html}`;
        }

        return res.send(html);
      }

      // High-performance caching for non-HTML game assets (wasm, js, png, mp3, css, etc.)
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800, immutable');

      // Stream binary body directly using Node Readable stream for lowest latency
      if (upstreamRes.body) {
        // @ts-ignore: Readable.fromWeb supports web ReadableStream
        const nodeStream = Readable.fromWeb(upstreamRes.body as any);
        nodeStream.pipe(res);
      } else {
        const buffer = Buffer.from(await upstreamRes.arrayBuffer());
        return res.send(buffer);
      }
    } catch (err: any) {
      if (res.headersSent) return;
      console.error('Proxy fetch error:', err?.message || err);
      return res.status(500).send(`
        <div style="font-family: sans-serif; background: #0b0f19; color: #fff; padding: 30px; text-align: center; height: 100vh; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; align-items: center;">
          <h2 style="color: #ff4d4f; margin-bottom: 10px;">Connection Refused or Timed Out</h2>
          <p style="color: #94a3b8; max-width: 500px; font-size: 14px; line-height: 1.6;">
            This website (${encodeURIComponent(targetUrl)}) took too long or restricted direct proxy framing.
          </p>
          <div style="margin-top: 20px; display: flex; gap: 10px;">
            <a href="${targetUrl}" target="_blank" rel="noopener noreferrer" style="background: #00A2FF; color: white; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: bold; font-size: 13px;">
              Launch Direct in New Tab
            </a>
          </div>
        </div>
      `);
    }
  });

  // ============================================================================
  // THE BINDING OF ISAAC (APPID 250900) LOCKED STEAM WORKSHOP & MOD CATALOGUE
  // ============================================================================
  const ISAAC_APP_ID = 250900;
  const ISAAC_MOD_BUDGET_BYTES = 96 * 1024 * 1024; // 96 MiB browser loader cap
  const ISAAC_CACHE_DIR = path.join(os.tmpdir(), 'isaac-mods-cache');
  const ISAAC_INDEX_FILE = path.join(ISAAC_CACHE_DIR, 'index.json');

  interface CachedIsaacMod {
    id: string;
    name: string;
    description: string;
    previewUrl: string;
    bytes: number;
    fileSize: number;
    subscriptions: number;
    tags: string[];
    addedAt: string;
    zipPath: string;
  }

  try {
    fs.mkdirSync(ISAAC_CACHE_DIR, { recursive: true });
  } catch {}

  function zipHasRealFiles(buffer: Buffer): boolean {
    if (buffer.length < 22 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) return false;
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
      if (buffer.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return false;
    const count = buffer.readUInt16LE(eocd + 10);
    let p = buffer.readUInt32LE(eocd + 16);
    for (let i = 0; i < count && p + 46 <= buffer.length; i++) {
      if (buffer.readUInt32LE(p) !== 0x02014b50) break;
      const nlen = buffer.readUInt16LE(p + 28);
      const elen = buffer.readUInt16LE(p + 30);
      const clen = buffer.readUInt16LE(p + 32);
      const name = buffer.subarray(p + 46, p + 46 + nlen).toString('utf8');
      if (name && !name.endsWith('/')) return true;
      p += 46 + nlen + elen + clen;
    }
    return false;
  }

  const cachedIsaacModsMap = new Map<string, CachedIsaacMod>();
  let prunedInvalidCache = false;
  try {
    if (fs.existsSync(ISAAC_INDEX_FILE)) {
      const savedList: CachedIsaacMod[] = JSON.parse(fs.readFileSync(ISAAC_INDEX_FILE, 'utf-8'));
      if (Array.isArray(savedList)) {
        for (const m of savedList) {
          if (m?.id && m?.zipPath && fs.existsSync(m.zipPath)) {
            const buf = fs.readFileSync(m.zipPath);
            if (zipHasRealFiles(buf)) {
              cachedIsaacModsMap.set(m.id, m);
            } else {
              prunedInvalidCache = true;
              try {
                fs.unlinkSync(m.zipPath);
              } catch {}
            }
          }
        }
      }
    }
  } catch {}

  const persistIsaacIndex = () => {
    try {
      fs.writeFileSync(ISAAC_INDEX_FILE, JSON.stringify(Array.from(cachedIsaacModsMap.values()), null, 2));
    } catch {}
  };
  if (prunedInvalidCache) {
    persistIsaacIndex();
  }

  async function fetchSteamPublishedDetails(ids: string[]) {
    if (!ids.length) return [];
    const body = new URLSearchParams({ itemcount: String(ids.length) });
    ids.forEach((id, i) => body.append(`publishedfileids[${i}]`, id));

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const resp = await fetch('https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/', {
        method: 'POST',
        signal: ac.signal,
        body,
      });
      const data: any = await resp.json();
      return Array.isArray(data?.response?.publishedfiledetails) ? data.response.publishedfiledetails : [];
    } finally {
      clearTimeout(timer);
    }
  }

  function cleanSteamBbCode(text: string): string {
    return (text || '')
      .replace(/\[img\][\s\S]*?\[\/img\]/gi, '')
      .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
      .replace(/\[\/?[a-z0-9=*#]+\]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Strictly searches Steam Workshop ONLY for AppID 250900 (Binding of Isaac)
  app.get('/api/isaac/workshop/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sortParam = typeof req.query.sort === 'string' ? req.query.sort : 'totaluniquesubscribers';
    const tagParam = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);

    const allowedSorts: Record<string, string> = {
      totaluniquesubscribers: 'totaluniquesubscribers',
      trend: 'trend',
      mostrecent: 'mostrecent',
      toprated: 'toprated',
      textsearch: 'textsearch',
    };
    const sort = allowedSorts[sortParam] || (q ? 'textsearch' : 'totaluniquesubscribers');

    try {
      let candidateIds: string[] = [];

      // Support pasting a Steam Workshop URL or numeric Workshop ID directly
      const urlIdMatch = q.match(/sharedfiles\/filedetails\/\?id=(\d+)/i) || (/^\d{6,12}$/.test(q) ? [q, q] : null);
      if (urlIdMatch) {
        candidateIds = [urlIdMatch[1]];
      } else {
        const browseUrl = new URL('https://steamcommunity.com/workshop/browse/');
        browseUrl.searchParams.set('appid', String(ISAAC_APP_ID));
        browseUrl.searchParams.set('section', 'readytouseitems');
        browseUrl.searchParams.set('browsesort', q && sort === 'totaluniquesubscribers' ? 'textsearch' : sort);
        browseUrl.searchParams.set('actualsort', q && sort === 'totaluniquesubscribers' ? 'textsearch' : sort);
        browseUrl.searchParams.set('p', String(page));
        if (q) browseUrl.searchParams.set('searchtext', q);
        if (tagParam && tagParam !== 'All') {
          browseUrl.searchParams.append('requiredtags[]', tagParam);
        }

        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 10000);
        let html = '';
        try {
          const browseRes = await fetch(browseUrl.toString(), {
            signal: ac.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          });
          html = await browseRes.text();
        } finally {
          clearTimeout(timer);
        }
        const matches = [...html.matchAll(/sharedfiles\/filedetails\/\?id=(\d+)/g)].map((m) => m[1]);
        candidateIds = [...new Set(matches)].slice(0, 24);
      }

      if (!candidateIds.length) {
        return res.json({
          appId: ISAAC_APP_ID,
          appName: 'The Binding of Isaac: Rebirth / Repentance+',
          page,
          hasMore: false,
          items: [],
        });
      }

      const details = await fetchSteamPublishedDetails(candidateIds);

      // Strictly enforce creator_app_id === 250900 & consumer_app_id === 250900 (no other Steam games allowed)
      const items = details
        .filter(
          (d: any) =>
            d &&
            d.result === 1 &&
            Number(d.creator_app_id) === ISAAC_APP_ID &&
            Number(d.consumer_app_id) === ISAAC_APP_ID &&
            Number(d.file_size) > 0
        )
        .map((d: any) => {
          const id = String(d.publishedfileid);
          const fileSize = Number(d.file_size) || 0;
          const cached = cachedIsaacModsMap.get(id);
          return {
            id,
            title: String(d.title || `Mod ${id}`),
            description: cleanSteamBbCode(d.description || '').slice(0, 280),
            previewUrl: String(d.preview_url || ''),
            fileSize,
            subscriptions: Number(d.subscriptions) || 0,
            favorited: Number(d.favorited) || 0,
            views: Number(d.views) || 0,
            timeUpdated: Number(d.time_updated) || 0,
            tags: Array.isArray(d.tags) ? d.tags.map((t: any) => String(t.tag || '')).filter(Boolean) : [],
            workshopUrl: `https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`,
            withinBudget: fileSize <= ISAAC_MOD_BUDGET_BYTES,
            added: !!cached,
            cachedZipBytes: cached?.bytes || null,
          };
        });

      return res.json({
        appId: ISAAC_APP_ID,
        appName: 'The Binding of Isaac: Rebirth / Repentance+',
        page,
        hasMore: !urlIdMatch && candidateIds.length >= 18,
        items,
      });
    } catch (err: any) {
      console.error('Isaac workshop search error:', err?.message || err);
      return res.status(502).json({
        error: 'Unable to reach Steam Workshop right now. Try again in a moment.',
      });
    }
  });

  async function resolveAndDownloadIsaacModZip(id: string): Promise<{ buffer: Buffer; detail: any }> {
    const details = await fetchSteamPublishedDetails([id]);
    const detail = details[0];
    if (
      !detail ||
      detail.result !== 1 ||
      Number(detail.creator_app_id) !== ISAAC_APP_ID ||
      Number(detail.consumer_app_id) !== ISAAC_APP_ID
    ) {
      throw new Error('This Workshop item does not belong to The Binding of Isaac (App 250900).');
    }

    const expectedSize = Number(detail.file_size) || 0;
    if (expectedSize > ISAAC_MOD_BUDGET_BYTES) {
      throw new Error(
        `Mod is ${(expectedSize / 1048576).toFixed(1)} MB, exceeding the 96 MB browser mod limit.`
      );
    }

    let downloadUrl = typeof detail.file_url === 'string' && detail.file_url.startsWith('http') ? detail.file_url : '';

    if (!downloadUrl) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 15000);
      try {
        const swdRes = await fetch('http://steamworkshop.download/online/steamonline.php', {
          method: 'POST',
          signal: ac.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: `http://steamworkshop.download/download/view/${id}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: new URLSearchParams({ item: id, app: String(ISAAC_APP_ID) }),
        });
        const swdText = await swdRes.text();
        const linkMatch = swdText.match(/href=['"](https?:\/\/[^'"]+\.zip)['"]/i);
        if (linkMatch) {
          downloadUrl = linkMatch[1];
        } else if (swdText.toLowerCase().includes('disabled file downloads')) {
          throw new Error(
            'Steam restricts automated public mirror downloads for this specific Workshop upload. Download its .zip manually or choose another mod from search.'
          );
        } else {
          throw new Error('Workshop download mirror could not resolve an archive for this item.');
        }
      } finally {
        clearTimeout(timer);
      }
    }

    const zipAc = new AbortController();
    const zipTimer = setTimeout(() => zipAc.abort(), 30000);
    try {
      const zipRes = await fetch(downloadUrl, { signal: zipAc.signal });
      if (!zipRes.ok) {
        throw new Error(`Archive server responded with HTTP ${zipRes.status}.`);
      }
      const buffer = Buffer.from(await zipRes.arrayBuffer());
      if (buffer.length < 22 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        throw new Error('Downloaded file was not a valid .zip mod archive.');
      }
      if (!zipHasRealFiles(buffer)) {
        throw new Error(
          'Steam Workshop mirror returned an empty folder archive for this mod (Steam restricts direct downloads for this upload).'
        );
      }
      if (buffer.length > ISAAC_MOD_BUDGET_BYTES) {
        throw new Error(
          `Archive is ${(buffer.length / 1048576).toFixed(1)} MB, exceeding the 96 MB browser mod limit.`
        );
      }
      return { buffer, detail };
    } finally {
      clearTimeout(zipTimer);
    }
  }

  // Add a Workshop mod to the Isaac Mod Catalogue & download cache
  app.post('/api/isaac/workshop/add', async (req, res) => {
    const id = String(req.body?.id || '').trim();
    if (!/^\d{5,14}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid Steam Workshop mod ID.' });
    }

    const existing = cachedIsaacModsMap.get(id);
    if (existing && fs.existsSync(existing.zipPath)) {
      return res.json({ success: true, mod: existing });
    }

    try {
      const { buffer, detail } = await resolveAndDownloadIsaacModZip(id);
      const zipPath = path.join(ISAAC_CACHE_DIR, `${id}.zip`);
      fs.writeFileSync(zipPath, buffer);

      const entry: CachedIsaacMod = {
        id,
        name: String(detail.title || `Workshop Mod ${id}`),
        description: cleanSteamBbCode(detail.description || '').slice(0, 240),
        previewUrl: String(detail.preview_url || ''),
        bytes: buffer.length,
        fileSize: Number(detail.file_size) || buffer.length,
        subscriptions: Number(detail.subscriptions) || 0,
        tags: Array.isArray(detail.tags) ? detail.tags.map((t: any) => String(t.tag || '')).filter(Boolean) : [],
        addedAt: new Date().toISOString(),
        zipPath,
      };
      cachedIsaacModsMap.set(id, entry);
      persistIsaacIndex();

      return res.json({ success: true, mod: entry });
    } catch (err: any) {
      return res.status(422).json({ error: err?.message || 'Failed to download mod from Steam Workshop.' });
    }
  });

  // List added Isaac mods for UI
  app.get('/api/isaac/mods', (_req, res) => {
    const list = Array.from(cachedIsaacModsMap.values()).map(({ zipPath: _zp, ...rest }) => rest);
    res.json({ mods: list, budgetBytes: ISAAC_MOD_BUDGET_BYTES });
  });

  // Remove an added Isaac mod from catalogue
  app.delete('/api/isaac/mods/:id', (req, res) => {
    const id = String(req.params.id || '').trim();
    const existing = cachedIsaacModsMap.get(id);
    if (existing) {
      try {
        if (fs.existsSync(existing.zipPath)) fs.unlinkSync(existing.zipPath);
      } catch {}
      cachedIsaacModsMap.delete(id);
      persistIsaacIndex();
    }
    res.json({ success: true });
  });

  // Direct .zip download endpoint for drag-and-drop into Isaac IMPORT MOD
  app.get('/api/isaac/workshop/zip/:id', async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!/^\d{5,14}$/.test(id)) {
      return res.status(400).send('Invalid mod ID.');
    }

    try {
      let existing = cachedIsaacModsMap.get(id);
      let buffer: Buffer;
      let modName = existing?.name || `isaac-mod-${id}`;

      if (existing && fs.existsSync(existing.zipPath)) {
        buffer = fs.readFileSync(existing.zipPath);
      } else {
        const resolved = await resolveAndDownloadIsaacModZip(id);
        buffer = resolved.buffer;
        modName = String(resolved.detail?.title || modName);
      }

      const safeFilename =
        modName
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || `isaac-mod-${id}`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-${id}.zip"`);
      res.setHeader('Content-Length', String(buffer.length));
      return res.send(buffer);
    } catch (err: any) {
      return res.status(422).json({ error: err?.message || 'Unable to download mod .zip.' });
    }
  });

  // Native Isaac Web Port (?catalogue=...) CORS + COEP-friendly endpoints
  const setIsaacCatalogueCors = (res: express.Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'no-cache');
  };

  app.options('/api/isaac-mods/*', (_req, res) => {
    setIsaacCatalogueCors(res);
    res.status(204).end();
  });

  const ISAAC_MOD_PART_SIZE = 3 * 1024 * 1024;

  app.get('/api/isaac-mods/catalogue.json', (_req, res) => {
    setIsaacCatalogueCors(res);
    const mods = Array.from(cachedIsaacModsMap.values()).map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      bytes: m.bytes,
      parts: Math.max(1, Math.ceil((m.bytes || 0) / ISAAC_MOD_PART_SIZE)),
    }));
    res.json({ mods });
  });

  app.get('/api/isaac-mods/m/:file', (req, res) => {
    setIsaacCatalogueCors(res);
    const match = String(req.params.file || '').match(/^(\d+)\.(\d+)\.bin$/);
    if (!match) {
      return res.status(404).send('Mod part not found.');
    }
    const mod = cachedIsaacModsMap.get(match[1]);
    const partIdx = Number(match[2]);
    if (!mod || !fs.existsSync(mod.zipPath) || !Number.isInteger(partIdx) || partIdx < 0) {
      return res.status(404).send('Mod archive not found.');
    }
    const totalBytes = fs.statSync(mod.zipPath).size;
    const partCount = Math.max(1, Math.ceil(totalBytes / ISAAC_MOD_PART_SIZE));
    if (partIdx >= partCount) {
      return res.status(404).send('Mod part out of range.');
    }
    const start = partIdx * ISAAC_MOD_PART_SIZE;
    const end = Math.min(totalBytes, start + ISAAC_MOD_PART_SIZE) - 1;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(end - start + 1));
    return fs.createReadStream(mod.zipPath, { start, end }).pipe(res);
  });

  // ============================================================================
  // ISAAC WEB PORT HOST PROXY (/api/isaac-game)
  // - Pure HTTP 200 <=3 MB segmented/sliced delivery (zero HTTP 206 / Range headers from browser)
  // - Main-window async preadBytes with read-ahead cache (zero blob: Worker cookie loss)
  // - Fixes empty MODS screen (always seeds IMPORT MOD) + auto-syncs Workshop mods
  // ============================================================================
  const ISAAC_UPSTREAM_BASE = 'https://truffled.lol/games/boir';
  const ISAAC_HTML_CACHE_FILE = path.join(ISAAC_CACHE_DIR, 'boir-upstream-index.html');
  const ISAAC_CHUNKS_CACHE_DIR = path.join(ISAAC_CACHE_DIR, 'chunks');
  const ISAAC_PORTABLE_PART_SIZE = 1024 * 1024;
  const ISAAC_SLICE_MAX_BYTES = 4 * 1024 * 1024;
  try {
    fs.mkdirSync(ISAAC_CHUNKS_CACHE_DIR, { recursive: true });
  } catch {}
  let cachedPatchedBoirHtml: string | null = null;

  function buildPatchedPortableScript(): string {
    return `(function () {
  function showEarlyErr(title, text) {
    try {
      var s = document.getElementById('status');
      if (s) s.textContent = title + (text ? ': ' + text : '');
      var p = document.getElementById('error');
      var t = document.getElementById('error-title');
      var x = document.getElementById('error-text');
      if (p && t && x) { t.textContent = title; x.textContent = text || ''; p.hidden = false; }
    } catch (e) {}
  }
  window.__isaacShowError = showEarlyErr;
  window.addEventListener('error', function (ev) { showEarlyErr('Script error', ev.message || 'Unknown error'); });
  window.addEventListener('unhandledrejection', function (ev) { var r = ev.reason; showEarlyErr('Load error', (r && r.message) ? r.message : String(r || 'Rejected')); });

  var P = window.__isaacPortableData;
  var S = P.streams;
  var cache = new Map(), inline = P.blobs || null, ranges = true;
  var PART_SIZE = ${ISAAC_PORTABLE_PART_SIZE};
  var SLICE_BASE = '/api/isaac-game/slice';
  var CHUNK_BASE = P.base || '/api/isaac-game/c';
  var MAX_PART_INFLIGHT = 3;
  var pieceInflight = new Map();
  var sliceCache = new Map();
  var sliceInflight = new Map();
  var chunkBytesGot = new Map();
  var chunkBytesTotal = new Map();
  var DEFAULT_CORE_BYTES = 44046118;
  var activeStatusNote = '';

  if (Array.isArray(P.coreSizes)) {
    for (var ci = 0; ci < P.coreSizes.length; ci++) {
      if (P.coreSizes[ci] > 0) chunkBytesTotal.set('0:' + ci, P.coreSizes[ci]);
    }
  }

  function reportCoreProgress(label) {
    if (typeof label === 'string') activeStatusNote = label;
    var got = 0, knownTot = 0, nKnown = 0;
    chunkBytesGot.forEach(function (v) { got += v; });
    chunkBytesTotal.forEach(function (v) { knownTot += v; nKnown += 1; });
    var estTotal = nKnown >= 4 ? knownTot : Math.max(DEFAULT_CORE_BYTES, got + 1048576);
    var pct = Math.max(1, Math.min(76, Math.round((76 * got) / Math.max(1, estTotal))));
    window.__isaacLoadedPct = pct;
    try {
      var bf = document.getElementById('bar-fill');
      if (bf) bf.style.width = pct + '%';
      var st = document.getElementById('status');
      if (st) {
        var mbText = (got / 1048576).toFixed(1) + ' / ' + (estTotal / 1048576).toFixed(1) + ' MB';
        st.textContent = activeStatusNote ? (activeStatusNote + ' (' + mbText + ')') : ('loading core ' + pct + '% (' + mbText + ')');
      }
      if (P.onChunk) P.onChunk(pct, 100);
    } catch (e) {}
  }

  var KEY = P.key ? (function () {
    var b = atob(P.key), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  })() : null;
  function unscramble(bytes, pos) {
    if (!KEY) return bytes;
    for (var i = 0; i < bytes.length; i++) {
      var at = pos + i;
      bytes[i] ^= KEY[at & 255] ^ ((at >> 8) & 255);
    }
    return bytes;
  }
  var loaded = Object.create(null), loadedN = 0;
  function note(s, i) {
    var k = s + ':' + i;
    if (loaded[k]) return;
    loaded[k] = 1; loadedN += 1;
  }
  function decode(b) {
    return (typeof Uint8Array.fromBase64 === 'function')
      ? Uint8Array.fromBase64(b)
      : (function () { var s = atob(b), a = new Uint8Array(s.length); for (var k = 0; k < s.length; k++) a[k] = s.charCodeAt(k); return a; })();
  }
  function span(s, a, b) {
    var st = S[s], parts = [], o = 0;
    for (var pos = a; pos < b;) {
      var i = Math.floor(pos / st.size), within = pos % st.size;
      var take = Math.min(st.size - within, b - pos);
      parts.push({ s: s, i: i, within: within, take: take, at: o });
      o += take; pos += take;
    }
    return parts;
  }
  function fileOf(s, i) {
    return S[s].tag + i + '.bin';
  }
  function sliceUrl(s, i, query) {
    var v = S[s].v && S[s].v[i];
    return SLICE_BASE + '/' + fileOf(s, i) + '?' + query + (v ? '&v=' + v : '');
  }
  function wholeChunkUrl(s, i) {
    var v = S[s].v && S[s].v[i];
    return CHUNK_BASE + '/' + fileOf(s, i) + (v ? '?v=' + v : '');
  }

  // Bounded concurrency queue for core part fetches so proxies never saturate
  var partInflightCount = 0;
  var partWaitQueue = [];
  function withPartSlot(fn) {
    return new Promise(function (resolve, reject) {
      function run() {
        partInflightCount += 1;
        Promise.resolve().then(fn).then(
          function (res) { partInflightCount -= 1; drainPartQueue(); resolve(res); },
          function (err) { partInflightCount -= 1; drainPartQueue(); reject(err); }
        );
      }
      if (partInflightCount < MAX_PART_INFLIGHT) run();
      else partWaitQueue.push(run);
    });
  }
  function drainPartQueue() {
    while (partInflightCount < MAX_PART_INFLIGHT && partWaitQueue.length) {
      var next = partWaitQueue.shift();
      next();
    }
  }

  async function fetchAndReadWithRetry(url, label, partKey, opts) {
    var o = opts || {};
    var maxAttempts = o.attempts || 4;
    var headerTimeoutMs = o.headerTimeoutMs || 15000;
    var stallTimeoutMs = o.stallTimeoutMs || 8000;
    var allow416 = !!o.allow416;
    var lastErr = null;

    for (var attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        if (partKey) {
          chunkBytesGot.set(partKey, 0);
          reportCoreProgress('retrying ' + label + ' (' + (attempt + 1) + '/' + maxAttempts + ')');
        }
        await new Promise(function (res) { setTimeout(res, 350 * attempt); });
      }
      var ac = new AbortController();
      var headerTimer = setTimeout(function () { ac.abort(new Error(label + ' response timeout')); }, headerTimeoutMs);
      var stallTimer = null;
      try {
        var r = await fetch(url, { credentials: 'same-origin', signal: ac.signal });
        clearTimeout(headerTimer);
        if (allow416 && (r.status === 416 || r.status === 404)) {
          return { eof: true, status: r.status, headers: r.headers, bytes: new Uint8Array(0) };
        }
        var ct = (r.headers.get('content-type') || '').toLowerCase();
        if (!r.ok || ct.indexOf('text/html') !== -1) {
          throw new Error(label + ': HTTP ' + r.status + (ct.indexOf('text/html') !== -1 ? ' (html redirect)' : ''));
        }
        var bytes;
        if (!r.body || !r.body.getReader) {
          stallTimer = setTimeout(function () { ac.abort(new Error(label + ' body timeout')); }, stallTimeoutMs * 2);
          bytes = new Uint8Array(await r.arrayBuffer());
          clearTimeout(stallTimer);
          if (partKey) {
            chunkBytesGot.set(partKey, bytes.length);
            reportCoreProgress('');
          }
        } else {
          var reader = r.body.getReader(), chunks = [], total = 0;
          for (;;) {
            stallTimer = setTimeout(function () { ac.abort(new Error(label + ' stream stalled')); }, stallTimeoutMs);
            var step = await reader.read();
            clearTimeout(stallTimer);
            stallTimer = null;
            if (step.done) break;
            var val = step.value;
            chunks.push(val);
            total += val.length;
            if (partKey) {
              chunkBytesGot.set(partKey, total);
              reportCoreProgress('');
            }
          }
          bytes = new Uint8Array(total);
          var off = 0;
          for (var k = 0; k < chunks.length; k++) { bytes.set(chunks[k], off); off += chunks[k].length; }
        }
        if (o.requireNonEmpty && bytes.length === 0) {
          throw new Error(label + ': empty body');
        }
        return { eof: false, status: r.status, headers: r.headers, bytes: bytes };
      } catch (err) {
        clearTimeout(headerTimer);
        if (stallTimer) clearTimeout(stallTimer);
        lastErr = err;
      }
    }
    throw lastErr || new Error(label + ': fetch failed');
  }

  async function piece(s, i) {
    var key = s + ':' + i, hit = cache.get(key);
    if (hit) return hit;
    var pending = pieceInflight.get(key);
    if (pending) return pending;
    var job = (async function () {
      var fName = fileOf(s, i);
      var raw = null;
      try {
        var r0 = await withPartSlot(function () {
          return fetchAndReadWithRetry(sliceUrl(s, i, 'part=0'), fName + '#0', key + ':0', { requireNonEmpty: true });
        });
        var countHdr = Number(r0.headers.get('x-part-count') || '0');
        var totalBytesHdr = Number(r0.headers.get('x-total-bytes') || '0');
        if (totalBytesHdr > 0) chunkBytesTotal.set(key, totalBytesHdr);
        var partBufs = [r0.bytes];

        if (countHdr > 1) {
          var rest = [];
          for (var idx = 1; idx < countHdr; idx++) {
            (function (n) {
              rest.push(withPartSlot(function () {
                return fetchAndReadWithRetry(sliceUrl(s, i, 'part=' + n), fName + '#' + n, key + ':' + n, { requireNonEmpty: true })
                  .then(function (res) { return res.bytes; });
              }));
            })(idx);
          }
          var restBufs = await Promise.all(rest);
          for (var j = 0; j < restBufs.length; j++) partBufs.push(restBufs[j]);
        } else if (!countHdr && r0.bytes.length === PART_SIZE) {
          for (var n = 1; n < 128; n++) {
            var rn = await withPartSlot(function () {
              return fetchAndReadWithRetry(sliceUrl(s, i, 'part=' + n), fName + '#' + n, key + ':' + n, { allow416: true });
            });
            if (rn.eof || !rn.bytes.length) break;
            partBufs.push(rn.bytes);
            if (rn.bytes.length < PART_SIZE) break;
          }
        }
        var totalLen = partBufs.reduce(function (sum, b) { return sum + b.length; }, 0);
        raw = new Uint8Array(totalLen);
        var off = 0;
        for (var k = 0; k < partBufs.length; k++) { raw.set(partBufs[k], off); off += partBufs[k].length; }
      } catch (partErr) {
        chunkBytesGot.forEach(function (_v, ck) {
          if (ck.indexOf(key + ':') === 0) chunkBytesGot.delete(ck);
        });
        var full = await fetchAndReadWithRetry(wholeChunkUrl(s, i), fName + ' full', key + ':full', {
          attempts: 3,
          headerTimeoutMs: 25000,
          stallTimeoutMs: 12000,
          requireNonEmpty: true
        });
        raw = full.bytes;
        if (raw.length > 0 && !chunkBytesTotal.get(key)) chunkBytesTotal.set(key, raw.length);
      }
      note(s, i);
      raw = unscramble(raw, i * S[s].size);
      var u = S[s].gz
        ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
        : raw;
      cache.set(key, u);
      return u;
    })().finally(function () { pieceInflight.delete(key); });
    pieceInflight.set(key, job);
    return job;
  }

  function cacheSlice(key, bytes) {
    if (sliceCache.has(key)) sliceCache.delete(key);
    sliceCache.set(key, bytes);
    while (sliceCache.size > 72) {
      sliceCache.delete(sliceCache.keys().next().value);
    }
  }
  function fetchSliceWindow(s, i, within, take) {
    var key = s + ':' + i + ':' + within + ':' + take;
    var cached = sliceCache.get(key);
    if (cached) {
      sliceCache.delete(key);
      sliceCache.set(key, cached);
      return Promise.resolve(cached);
    }
    var pending = sliceInflight.get(key);
    if (pending) return pending;
    var end = within + take - 1;
    var p = fetchAndReadWithRetry(sliceUrl(s, i, 's=' + within + '&e=' + end), fileOf(s, i) + '@' + within, null, {
      attempts: 4,
      headerTimeoutMs: 15000,
      stallTimeoutMs: 8000,
      requireNonEmpty: true
    })
      .then(function (res) {
        var u = unscramble(res.bytes, i * S[s].size + within);
        note(s, i);
        cacheSlice(key, u);
        return u;
      })
      .finally(function () { sliceInflight.delete(key); });
    sliceInflight.set(key, p);
    return p;
  }
  async function ranged(p) {
    if (!ranges) return (await piece(p.s, p.i)).subarray(p.within, p.within + p.take);
    var u = await fetchSliceWindow(p.s, p.i, p.within, p.take);
    var cl = chunkLen(p.s, p.i);
    if (p.take >= 65536 && cl > 0) {
      var stSize = S[p.s].size;
      for (var k = 1; k <= 2; k++) {
        var absPos = p.i * stSize + p.within + k * p.take;
        var nextI = Math.floor(absPos / stSize);
        if (nextI >= count(p.s)) break;
        var nextWithin = absPos % stSize;
        var ncl = chunkLen(p.s, nextI);
        if (ncl <= 0 || nextWithin >= ncl) break;
        var nextTake = Math.min(p.take, ncl - nextWithin);
        if (nextTake > 0) fetchSliceWindow(p.s, nextI, nextWithin, nextTake).catch(function () {});
      }
    }
    return u;
  }
  async function gather(parts) {
    var total = parts.reduce(function (n, p) { return n + p.take; }, 0);
    var out = new Uint8Array(total), next = 0;
    async function worker() {
      for (;;) {
        var k = next++;
        if (k >= parts.length) return;
        var p = parts[k];
        var bytes = S[p.s].gz ? (await piece(p.s, p.i)).subarray(p.within, p.within + p.take) : await ranged(p);
        out.set(bytes, p.at);
      }
    }
    var crew = [];
    for (var w = 0; w < Math.min(4, parts.length); w++) crew.push(worker());
    await Promise.all(crew);
    return out;
  }
  function locate(rel, off, len) {
    var f = P.files[rel];
    if (!f) return null;
    var end = len ? Math.min(off + len, f.size) : f.size;
    return span(f.s, f.at + off, f.at + end);
  }
  function chunkLen(s, i) {
    var st = S[s];
    if (st.gz || typeof st.bytes !== 'number') return -1;
    var left = st.bytes - i * st.size;
    return left > st.size ? st.size : left;
  }
  async function probeRanges() {
    ranges = true;
    return true;
  }
  function count(s) {
    var st = S[s];
    if (typeof st.n === 'number') return st.n;
    if (typeof st.bytes === 'number' && st.size) return Math.ceil(st.bytes / st.size);
    return 0;
  }
  async function prefetchAll() {
    reportCoreProgress('connecting to game assets');
    var jobs = [], s, i, n;
    for (s = 0; s < S.length; s++) {
      if (ranges && S[s].gz === false) continue;
      n = count(s);
      for (i = 0; i < n; i++) jobs.push([s, i]);
    }
    await Promise.all(jobs.map(function (job) {
      return piece(job[0], job[1]);
    }));
    window.__isaacLoadedPct = 80;
    if (P.onChunk) { try { P.onChunk(80, 100); } catch (e) {} }
  }
  window.isaacPortable = {
    manifest: P.manifest,
    index: P.index,
    trail: P.trail || null,
    status: P.status,
    ready: (async function () {
      if (!P.base) return ranges;
      await probeRanges();
      await prefetchAll();
      return ranges;
    })(),
    ranges: function () { return ranges; },
    key: KEY,
    chunks: P.chunks || 0,
    rangesWhy: function () { return P.rangesWhy || null; },
    loaded: function () { return loadedN; },
    urlFor: null,
    bytesFor: P.base
      ? function (rel, off, len) { var p = locate(rel, off, len); return p ? gather(p) : null; }
      : function (rel, off, len) {
          var parts = locate(rel, off, len);
          if (!parts) return null;
          var total = parts.reduce(function (n, q) { return n + q.take; }, 0);
          var out = new Uint8Array(total);
          for (var k = 0; k < parts.length; k++) {
            var q = parts[k], key = q.s + ':' + q.i, u = cache.get(key);
            if (!u) { u = decode(inline[S[q.s].first + q.i]); cache.set(key, u); if (cache.size > 24) cache.delete(cache.keys().next().value); }
            out.set(u.subarray(q.within, q.within + q.take), q.at);
          }
          return out;
        },
  };
})();`;
  }

  function patchBoirIndexHtml(rawHtml: string): string {
    let html = rawHtml.replace(
      /<script[^>]*googletagmanager\.com\/gtag\/js[^>]*><\/script>\s*(?:<script>[\s\S]*?gtag[\s\S]*?<\/script>)?/gi,
      ''
    );

    const pDataMarker = 'window.__isaacPortableData = ';
    const pds = html.indexOf(pDataMarker);
    const pde = pds !== -1 ? html.indexOf(';</script>', pds) : -1;
    if (pds !== -1 && pde !== -1) {
      try {
        const pData = JSON.parse(html.slice(pds + pDataMarker.length, pde));
        pData.base = '/api/isaac-game/c';
        const st0 = Array.isArray(pData.streams) ? pData.streams[0] : null;
        if (st0 && st0.tag === 'a') {
          const n = typeof st0.n === 'number' ? st0.n : 4;
          const coreSizes: number[] = [];
          for (let i = 0; i < n; i++) {
            const safeV = (Array.isArray(st0.v) && st0.v[i]) || 'nov';
            const cp = path.join(ISAAC_CHUNKS_CACHE_DIR, `a${i}.bin.${safeV}`);
            coreSizes.push(fs.existsSync(cp) ? fs.statSync(cp).size : 0);
          }
          if (coreSizes.every((sz) => sz > 0)) {
            pData.coreSizes = coreSizes;
          }
        }
        html =
          html.slice(0, pds + pDataMarker.length) +
          JSON.stringify(pData).replace(/<\/script>/gi, '<\\/script>') +
          html.slice(pde);
      } catch {}
    }

    const modMarker = 'window.__isaacModules = ';
    const ms = html.indexOf(modMarker);
    const me = ms !== -1 ? html.indexOf(';</script>', ms) : -1;

    if (ms !== -1 && me !== -1) {
      const jsonStr = html.slice(ms + modMarker.length, me);
      const modules: Record<string, string> = JSON.parse(jsonStr);

      if (typeof modules['mods.mjs'] === 'string') {
        modules['mods.mjs'] = modules['mods.mjs']
          .replace('if(o.sentinel!==false&&on.length){', 'if(o.sentinel!==false){')
          .replace(
            'const have=new Set(mods.map((m)=>m.id));',
            'const have=new Set(mods.flatMap((m)=>m.workshopId?[m.id,String(m.workshopId)]:[m.id]));'
          );
      }

      if (typeof modules['play.mjs'] === 'string') {
        modules['play.mjs'] = modules['play.mjs']
          .replace(
            "import{createModsMenu,openModDb,listMods,MODS_DB}from'./mods.mjs';",
            "import{createModsMenu,openModDb,listMods,MODS_DB,putMod,deleteMod,planMod,fetchCatalogue,fetchMod}from'./mods.mjs';"
          )
          .replace(
            'if(portable&&portable.chunks){stages.chunks.total=portable.chunks;render();window.__isaacPortableData.onChunk=(got,total)=>{stages.chunks.received=got;stages.chunks.total=total||stages.chunks.total;stages.chunks.done=got>=stages.chunks.total;setStatus(`loading ${got} / ${stages.chunks.total}`);render();};}',
            'if(portable&&portable.chunks){stages.chunks.total=100;stages.chunks.received=window.__isaacLoadedPct||0;render();window.__isaacPortableData.onChunk=(got,total)=>{stages.chunks.received=got;stages.chunks.total=total||100;stages.chunks.done=got>=stages.chunks.total;render();};}'
          )
          .replace(
            'if(portable&&portable.ready){try{await portable.ready;}catch(e){throw new Error(`portable chunks: ${e&&e.message||e}`);}',
            'if(portable&&portable.ready){try{await portable.ready;}catch(e){const msg=`portable chunks: ${e&&e.message||e}`;if(window.__isaacShowError)window.__isaacShowError("Failed to download game chunks",msg);throw new Error(msg);}'
          )
          .replace(
            'const{instance,module}=await WebAssembly.instantiate(bytes,info);setStatus(\'loading\');receive(instance,module);',
            'setStatus(\'compiling engine (51 MB)...\');const{instance,module}=await WebAssembly.instantiate(bytes,info);setStatus(\'initializing runtime...\');receive(instance,module);'
          )
          .replace(
            "setStatus('loading');stages.module.received=0;import('./boot_web.mjs')",
            `stages.chunks.received=Math.max(stages.chunks.received||0,82);render();try{const catBase=params.get('catalogue')||(typeof window!=='undefined'?window.isaacModCatalogue:null)||'/api/isaac-mods';if(catBase){const cat=await Promise.race([fetchCatalogue(catBase),new Promise((_,rej)=>setTimeout(()=>rej(new Error('catalogue timeout')),8000))]);const db=await openModDb();if(db&&cat&&Array.isArray(cat.mods)){const existing=await listMods(db);const wantedIds=new Set(cat.mods.map((m)=>String(m.id)));for(const old of existing){if(old.workshopId&&!wantedIds.has(String(old.workshopId))){await deleteMod(db,old.id);}}const afterDelete=await listMods(db);const haveIds=new Set(afterDelete.flatMap((m)=>m.workshopId?[m.id,String(m.workshopId)]:[m.id]));const missing=cat.mods.filter((e)=>!haveIds.has(String(e.id)));if(missing.length)setStatus('syncing workshop mods...');let syncedAny=false;for(const entry of missing){try{const zipBytes=await fetchMod(catBase,entry);const rawEntries=await unzip(zipBytes.buffer.slice(zipBytes.byteOffset,zipBytes.byteOffset+zipBytes.byteLength));const{mod,files}=planMod(rawEntries,entry.name);mod.workshopId=String(entry.id);if(!haveIds.has(mod.id)){await putMod(db,mod,files);haveIds.add(mod.id);haveIds.add(String(entry.id));syncedAny=true;}}catch(err){console.warn('[workshop-sync] skipped mod',entry.id,err);}}try{db.close();}catch{}if(syncedAny||(afterDelete.length>0)){try{await enableModsInOptions();}catch{}}}}}catch(err){console.warn('[workshop-sync]',err);}stages.chunks.received=88;render();setStatus('loading boot.wasm...');stages.module.received=0;import('./boot_web.mjs')`
          )
          .replace(
            'let lastFrame=0,lastT=performance.now(),firstFrameSeen=false,finished=false;setInterval(()=>{const f=window.isaacFrame||0;const now=performance.now();if(f>0&&!firstFrameSeen){firstFrameSeen=true;overlay.hidden=true;canvas.focus();}',
            'let lastFrame=0,lastT=performance.now(),firstFrameSeen=false,finished=false,mountTimer=null;setInterval(()=>{const f=window.isaacFrame||0;const now=performance.now();if(f>=3&&!firstFrameSeen){firstFrameSeen=true;overlay.hidden=true;canvas.focus();}else if(f>0&&!firstFrameSeen){stages.chunks.received=96;render();setStatus(\'mounting game assets...\');if(!mountTimer){mountTimer=setTimeout(()=>{if(!firstFrameSeen){firstFrameSeen=true;overlay.hidden=true;canvas.focus();}},15000);}}'
          );
      }

      const patchedJson = JSON.stringify(modules).replace(/<\/script>/gi, '<\\/script>');
      html = html.slice(0, ms + modMarker.length) + patchedJson + html.slice(me);
    }

    const pStart = html.indexOf('(function () {\n  var P = window.__isaacPortableData;');
    const pStartAlt = pStart !== -1 ? pStart : html.indexOf('(function () {  var P = window.__isaacPortableData;');
    if (pStartAlt !== -1) {
      const pEnd = html.indexOf('</script>', pStartAlt);
      if (pEnd !== -1) {
        html = html.slice(0, pStartAlt) + buildPatchedPortableScript() + html.slice(pEnd);
      }
    }

    html = html
      .replace('"base":"./c"', '"base":"/api/isaac-game/c"')
      .replace(
        '<script>window.isaacModCatalogue = "./mods";</script>',
        '<script>window.isaacModCatalogue = "/api/isaac-mods";</script>'
      );

    return html;
  }

  // Deduplicated background chunk cacher so slice/part reads hit local SSD in <1ms
  const inflightChunkWarmers = new Map<string, Promise<void>>();
  let bootPrewarmStarted = false;
  const ISAAC_UPSTREAM_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Referer: `${ISAAC_UPSTREAM_BASE}/index.html`,
  };

  function warmChunkToDisk(file: string, vParam: string, safeV: string): Promise<void> {
    const cacheKey = `${file}.${safeV}`;
    const destPath = path.join(ISAAC_CHUNKS_CACHE_DIR, cacheKey);
    try {
      if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
        return Promise.resolve();
      }
    } catch {}
    const existing = inflightChunkWarmers.get(cacheKey);
    if (existing) return existing;

    const job = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 60000);
        try {
          const res = await fetch(`${ISAAC_UPSTREAM_BASE}/c/${file}${vParam}`, {
            signal: ac.signal,
            headers: ISAAC_UPSTREAM_HEADERS,
          });
          clearTimeout(timer);
          if (!res.ok) {
            console.warn(`[isaac-warm] HTTP ${res.status} for ${file} (attempt ${attempt + 1})`);
            continue;
          }
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length === 0) continue;
          fs.writeFileSync(tmpPath, buf);
          fs.renameSync(tmpPath, destPath);
          return;
        } catch (err: any) {
          clearTimeout(timer);
          console.warn(`[isaac-warm] error for ${file} (attempt ${attempt + 1}):`, err?.message || err);
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {}
        }
      }
    })().finally(() => {
      inflightChunkWarmers.delete(cacheKey);
    });

    inflightChunkWarmers.set(cacheKey, job);
    return job;
  }

  function startBootPrewarmFromHtml(rawHtml: string) {
    if (bootPrewarmStarted) return;
    bootPrewarmStarted = true;
    try {
      const marker = 'window.__isaacPortableData = ';
      const ms = rawHtml.indexOf(marker);
      const me = ms !== -1 ? rawHtml.indexOf(';</script>', ms) : -1;
      if (ms === -1 || me === -1) return;
      const pData = JSON.parse(rawHtml.slice(ms + marker.length, me));
      const streams: Array<{ tag: string; v?: string[]; n?: number }> = Array.isArray(pData?.streams)
        ? pData.streams
        : [];
      const coreQueue: Array<{ file: string; vParam: string; safeV: string }> = [];
      const lazyQueue: Array<{ file: string; vParam: string; safeV: string }> = [];
      for (const st of streams) {
        const count = typeof st.n === 'number' ? st.n : Array.isArray(st.v) ? st.v.length : 0;
        for (let i = 0; i < count; i++) {
          const v = Array.isArray(st.v) ? st.v[i] : '';
          const entry = {
            file: `${st.tag}${i}.bin`,
            vParam: v ? `?v=${v}` : '',
            safeV: v || 'nov',
          };
          if (st.tag === 'a') coreQueue.push(entry);
          else lazyQueue.push(entry);
        }
      }
      const priority = (f: string) => {
        const n = parseInt(f.slice(1), 10);
        if (n <= 8 || n === 21 || n === 23) return 0;
        return 1;
      };
      lazyQueue.sort((x, y) => priority(x.file) - priority(y.file));

      (async () => {
        let cIdx = 0;
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            while (cIdx < coreQueue.length) {
              const item = coreQueue[cIdx++];
              await warmChunkToDisk(item.file, item.vParam, item.safeV);
            }
          })
        );
        let lIdx = 0;
        await Promise.all(
          Array.from({ length: 2 }, async () => {
            while (lIdx < lazyQueue.length) {
              const item = lazyQueue[lIdx++];
              await warmChunkToDisk(item.file, item.vParam, item.safeV);
            }
          })
        );
      })().catch(() => {});
    } catch {}
  }

  function serveCachedChunkFile(
    req: express.Request,
    res: express.Response,
    cachedChunkPath: string,
    totalSize: number
  ) {
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Vary', 'Range');
    res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');

    if (rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
      if (!m) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      return fs.createReadStream(cachedChunkPath, { start, end }).pipe(res);
    }

    res.status(200);
    res.setHeader('Content-Length', String(totalSize));
    return fs.createReadStream(cachedChunkPath).pipe(res);
  }

  app.get('/api/isaac-game/boot-trail.json', (_req, res) => {
    res.status(404).end();
  });

  async function ensureIsaacHtmlLoaded(): Promise<string> {
    if (!cachedPatchedBoirHtml) {
      let rawHtml = '';
      if (fs.existsSync(ISAAC_HTML_CACHE_FILE)) {
        rawHtml = fs.readFileSync(ISAAC_HTML_CACHE_FILE, 'utf-8');
      } else {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 20000);
        try {
          const upstream = await fetch(`${ISAAC_UPSTREAM_BASE}/index.html`, { signal: ac.signal });
          if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
          rawHtml = await upstream.text();
          try {
            fs.writeFileSync(ISAAC_HTML_CACHE_FILE, rawHtml, 'utf-8');
          } catch {}
        } finally {
          clearTimeout(timer);
        }
      }
      cachedPatchedBoirHtml = patchBoirIndexHtml(rawHtml);
      startBootPrewarmFromHtml(rawHtml);
    } else if (!bootPrewarmStarted && fs.existsSync(ISAAC_HTML_CACHE_FILE)) {
      try {
        startBootPrewarmFromHtml(fs.readFileSync(ISAAC_HTML_CACHE_FILE, 'utf-8'));
      } catch {}
    }
    return cachedPatchedBoirHtml;
  }

  app.get('/api/isaac-game/index.html', async (_req, res) => {
    try {
      const html = await ensureIsaacHtmlLoaded();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.send(html);
    } catch (err: any) {
      console.error('Failed to serve patched Isaac HTML:', err?.message || err);
      return res.redirect(`${ISAAC_UPSTREAM_BASE}/index.html`);
    }
  });

  // Pure HTTP 200 query-sliced & segmented endpoint (<= 3 MB parts, <= 4 MB slices)
  // Avoids HTTP 206 / Range headers and >4 MB proxy timeouts on AI Studio Cloud Run preview.
  app.get('/api/isaac-game/slice/:file', async (req, res) => {
    const file = String(req.params.file || '').trim();
    if (!/^[ab]\d{1,3}\.bin$/.test(file)) {
      return res.status(400).send('Invalid Isaac chunk filename.');
    }
    const rawV = typeof req.query.v === 'string' && /^[a-f0-9]{4,16}$/i.test(req.query.v) ? req.query.v : '';
    const vParam = rawV ? `?v=${rawV}` : '';
    const safeV = rawV || 'nov';
    const cachedChunkPath = path.join(ISAAC_CHUNKS_CACHE_DIR, `${file}.${safeV}`);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');
    res.setHeader('Access-Control-Expose-Headers', 'X-Part-Count, X-Total-Bytes');

    // Mode 1: Byte-range slice by query (?s=START&e=END), returned strictly as 200 OK
    if (req.query.s !== undefined && req.query.e !== undefined) {
      const start = Number(req.query.s);
      const end = Number(req.query.e);
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end < start ||
        end - start + 1 > ISAAC_SLICE_MAX_BYTES
      ) {
        return res.status(400).send('Invalid byte slice parameters.');
      }

      try {
        if (fs.existsSync(cachedChunkPath)) {
          const stat = fs.statSync(cachedChunkPath);
          if (stat.size > 0) {
            if (start >= stat.size) {
              return res.status(416).send('Slice start past EOF.');
            }
            const clampedEnd = Math.min(end, stat.size - 1);
            res.status(200);
            res.setHeader('Content-Length', String(clampedEnd - start + 1));
            return fs.createReadStream(cachedChunkPath, { start, end: clampedEnd }).pipe(res);
          }
        }
      } catch {}

      if (inflightChunkWarmers.size < 4) {
        warmChunkToDisk(file, vParam, safeV).catch(() => {});
      }

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 30000);
      res.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });
      try {
        const upstream = await fetch(`${ISAAC_UPSTREAM_BASE}/c/${file}${vParam}`, {
          signal: ac.signal,
          headers: { ...ISAAC_UPSTREAM_HEADERS, Range: `bytes=${start}-${end}` },
        });
        clearTimeout(timer);
        if (!upstream.ok && upstream.status !== 206) {
          return res.status(502).send(`Upstream slice HTTP ${upstream.status}`);
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        const expectedMax = end - start + 1;
        const out = upstream.status === 200 && buf.length > expectedMax ? buf.subarray(start, end + 1) : buf;
        res.status(200);
        res.setHeader('Content-Length', String(out.length));
        return res.send(out);
      } catch {
        clearTimeout(timer);
        if (!res.headersSent) return res.status(502).send('Failed to fetch Isaac slice.');
        return res.end();
      }
    }

    // Mode 2: Segmented chunk part (?part=N, <= 3 MB each, returned as 200 OK)
    const partIdx = req.query.part !== undefined ? Number(req.query.part) : 0;
    if (!Number.isInteger(partIdx) || partIdx < 0) {
      return res.status(400).send('Invalid part index.');
    }

    try {
      if (fs.existsSync(cachedChunkPath)) {
        const stat = fs.statSync(cachedChunkPath);
        if (stat.size > 0) {
          const partCount = Math.max(1, Math.ceil(stat.size / ISAAC_PORTABLE_PART_SIZE));
          if (partIdx >= partCount) {
            return res.status(416).send('Part index out of range.');
          }
          const start = partIdx * ISAAC_PORTABLE_PART_SIZE;
          const end = Math.min(stat.size, start + ISAAC_PORTABLE_PART_SIZE) - 1;
          res.status(200);
          res.setHeader('X-Part-Count', String(partCount));
          res.setHeader('X-Total-Bytes', String(stat.size));
          res.setHeader('Content-Length', String(end - start + 1));
          return fs.createReadStream(cachedChunkPath, { start, end }).pipe(res);
        }
      }
    } catch {}

    // Fast-path while cold: warm whole chunk in background, stream this <=3 MB Range part immediately
    warmChunkToDisk(file, vParam, safeV).catch(() => {});
    const pStart = partIdx * ISAAC_PORTABLE_PART_SIZE;
    const pEnd = pStart + ISAAC_PORTABLE_PART_SIZE - 1;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 30000);
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    try {
      const upstream = await fetch(`${ISAAC_UPSTREAM_BASE}/c/${file}${vParam}`, {
        signal: ac.signal,
        headers: { ...ISAAC_UPSTREAM_HEADERS, Range: `bytes=${pStart}-${pEnd}` },
      });
      clearTimeout(timer);
      if (upstream.status === 416) {
        return res.status(416).send('Part index out of range.');
      }
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(502).send(`Upstream part HTTP ${upstream.status}`);
      }
      const cr = upstream.headers.get('content-range') || '';
      const totalMatch = /\/(\d+)\s*$/.exec(cr);
      const buf = Buffer.from(await upstream.arrayBuffer());
      const totalSize = totalMatch ? Number(totalMatch[1]) : (upstream.status === 200 ? buf.length : 0);
      const out = upstream.status === 200 && buf.length > ISAAC_PORTABLE_PART_SIZE
        ? buf.subarray(pStart, pEnd + 1)
        : buf;
      if (totalSize > 0) {
        const partCount = Math.max(1, Math.ceil(totalSize / ISAAC_PORTABLE_PART_SIZE));
        res.setHeader('X-Part-Count', String(partCount));
        res.setHeader('X-Total-Bytes', String(totalSize));
      }
      res.status(200);
      res.setHeader('Content-Length', String(out.length));
      return res.send(out);
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) return res.status(502).send('Failed to stream chunk part.');
      return res.end();
    }
  });

  app.get('/api/isaac-game/c/:file', async (req, res) => {
    const file = String(req.params.file || '').trim();
    if (!/^[ab]\d{1,3}\.bin$/.test(file)) {
      return res.status(400).send('Invalid Isaac chunk filename.');
    }

    const vParam = typeof req.query.v === 'string' && /^[a-f0-9]{4,16}$/i.test(req.query.v) ? `?v=${req.query.v}` : '';
    const safeV = typeof req.query.v === 'string' && /^[a-f0-9]{4,16}$/i.test(req.query.v) ? req.query.v : 'nov';
    const cachedChunkPath = path.join(ISAAC_CHUNKS_CACHE_DIR, `${file}.${safeV}`);

    // Serve immediately from SSD cache (<1ms) if this chunk (a* or b*) is already cached
    try {
      if (fs.existsSync(cachedChunkPath)) {
        const stat = fs.statSync(cachedChunkPath);
        if (stat.size > 0) {
          return serveCachedChunkFile(req, res, cachedChunkPath, stat.size);
        }
      }
    } catch {}

    // If a real data Range slice (not a tiny 64-byte probe) hits an uncached chunk, warm the full chunk in background
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    if (rangeHeader && rangeHeader !== 'bytes=0-63') {
      warmChunkToDisk(file, vParam, safeV).catch(() => {});
    }

    const targetUrl = `${ISAAC_UPSTREAM_BASE}/c/${file}${vParam}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 30000);
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });

    try {
      const upstreamHeaders: Record<string, string> = {};
      if (rangeHeader) {
        upstreamHeaders['Range'] = rangeHeader;
      }
      const upstream = await fetch(targetUrl, {
        signal: ac.signal,
        headers: upstreamHeaders,
      });
      clearTimeout(timer);

      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).send(`Chunk upstream returned ${upstream.status}`);
      }

      if (!rangeHeader && upstream.status === 200) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        const tmpPath = `${cachedChunkPath}.${process.pid}.${Date.now()}.tmp`;
        try {
          fs.writeFileSync(tmpPath, buf);
          fs.renameSync(tmpPath, cachedChunkPath);
        } catch {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {}
        }
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(buf.length));
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Vary', 'Range');
        res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');
        return res.send(buf);
      }

      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      res.setHeader('Vary', 'Range');
      res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');

      if (!upstream.body) {
        return res.end();
      }
      const nodeStream = Readable.fromWeb(upstream.body as any);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      return nodeStream.pipe(res);
    } catch (err: any) {
      clearTimeout(timer);
      if (!res.headersSent) {
        return res.status(502).send('Failed to stream Isaac chunk.');
      }
      return res.end();
    }
  });

  // ============================================================================
  // MULTI-SITE AD-FREE MUSIC AGGREGATOR (/api/music/*)
  // Aggregates live playable tracks & links from YouTube Music, Spotify,
  // SoundCloud, Audius, Apple Music, and Deezer.
  // ============================================================================
  type MusicSource =
    | 'ytmusic'
    | 'spotify'
    | 'soundcloud'
    | 'audius'
    | 'apple'
    | 'deezer'
    | 'youtube'
    | 'direct';

  interface ServerMusicTrack {
    id: string;
    title: string;
    artist: string;
    album?: string;
    artwork?: string;
    durationSec: number;
    source: MusicSource;
    sourceName: string;
    sourceUrl: string;
    playbackType: 'youtube' | 'soundcloud' | 'audio' | 'resolve';
    playbackId?: string;
    streamUrl?: string;
    previewUrl?: string;
  }

  const MUSIC_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

  function parseDurationStr(text?: string): number {
    if (!text) return 0;
    const parts = String(text)
      .trim()
      .split(':')
      .map((n) => parseInt(n, 10));
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  const musicSearchCache = new Map<string, { at: number; tracks: ServerMusicTrack[] }>();
  const spotifyArtCache = new Map<string, string>();
  let cachedSpotifyPlaylists: { at: number; tracks: ServerMusicTrack[] } | null = null;
  let cachedScClientId: { id: string; at: number } | null = null;

  async function fetchJsonWithTimeout(url: string, headers: Record<string, string> = {}, timeoutMs = 7000): Promise<any> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ac.signal, headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchTextWithTimeout(url: string, headers: Record<string, string> = {}, timeoutMs = 8000): Promise<string> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ac.signal, headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } finally {
      clearTimeout(timer);
    }
  }

  async function getSoundCloudClientId(forceRefresh = false): Promise<string | null> {
    if (!forceRefresh && cachedScClientId && Date.now() - cachedScClientId.at < 3600_000) {
      return cachedScClientId.id;
    }
    try {
      const html = await fetchTextWithTimeout('https://soundcloud.com/discover', { 'User-Agent': MUSIC_UA });
      const scripts = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"'\s]+\.js/g)].map((m) => m[0]);
      for (let i = scripts.length - 1; i >= Math.max(0, scripts.length - 4); i--) {
        try {
          const js = await fetchTextWithTimeout(scripts[i], { 'User-Agent': MUSIC_UA }, 6000);
          const m = js.match(/client_id:"([a-zA-Z0-9]{20,40})"/);
          if (m) {
            cachedScClientId = { id: m[1], at: Date.now() };
            return m[1];
          }
        } catch {}
      }
    } catch {}
    return null;
  }

  async function searchYouTubeWeb(query: string, limit = 10): Promise<ServerMusicTrack[]> {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 7000);
      const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': MUSIC_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20240724.00.00', hl: 'en', gl: 'US' } },
          query,
        }),
      });
      clearTimeout(timer);
      if (!r.ok) return [];
      const data: any = await r.json();
      const sections =
        data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
      const out: ServerMusicTrack[] = [];
      for (const sec of sections) {
        const items = sec?.itemSectionRenderer?.contents || [];
        for (const it of items) {
          const v = it?.videoRenderer;
          if (!v || !v.videoId) continue;
          const durationSec = parseDurationStr(v.lengthText?.simpleText);
          if (durationSec <= 0 || durationSec > 1200) continue;
          const title = v.title?.runs?.map((run: any) => run.text).join('') || 'Unknown Track';
          const rawArtist = v.ownerText?.runs?.[0]?.text || 'YouTube Music';
          const artist = rawArtist.replace(/\s*-\s*Topic$/i, '').trim();
          out.push({
            id: `ytmusic:${v.videoId}`,
            title,
            artist,
            artwork: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
            durationSec,
            source: 'ytmusic',
            sourceName: 'YouTube Music',
            sourceUrl: `https://music.youtube.com/watch?v=${v.videoId}`,
            playbackType: 'youtube',
            playbackId: v.videoId,
          });
          if (out.length >= limit) return out;
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  async function searchYouTubeMusic(query: string, limit = 10): Promise<ServerMusicTrack[]> {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 7000);
      const r = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': MUSIC_UA,
          Origin: 'https://music.youtube.com',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20240724.01.00', hl: 'en', gl: 'US' } },
          query,
          params: 'EgWKAQIIAWoMEAMQBBAJEAoQBRAV',
        }),
      });
      clearTimeout(timer);
      if (!r.ok) return searchYouTubeWeb(query, limit);
      const data: any = await r.json();
      const tabs =
        data?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
      const out: ServerMusicTrack[] = [];
      for (const sec of tabs) {
        const items = sec?.musicShelfRenderer?.contents || [];
        for (const it of items) {
          const m = it?.musicResponsiveListItemRenderer;
          if (!m) continue;
          const vid =
            m?.playlistItemData?.videoId ||
            m?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
          if (!vid) continue;
          const cols: string[] = (m?.flexColumns || []).map((c: any) =>
            (c?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []).map((x: any) => x.text).join('')
          );
          const title = (cols[0] || '').trim();
          if (!title) continue;
          const metaParts = (cols[1] || '').split('•').map((s) => s.trim()).filter(Boolean);
          const artist = metaParts[0] || 'YouTube Music';
          const lastMeta = metaParts[metaParts.length - 1] || '';
          const durationSec = /^\d+:\d{2}/.test(lastMeta) ? parseDurationStr(lastMeta) : 0;
          const album = metaParts.length >= 3 && /^\d+:\d{2}/.test(lastMeta) ? metaParts[1] : undefined;
          const thumbs: any[] = m?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
          const artwork = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
          out.push({
            id: `ytmusic:${vid}`,
            title,
            artist,
            ...(album ? { album } : {}),
            artwork,
            durationSec,
            source: 'ytmusic',
            sourceName: 'YouTube Music',
            sourceUrl: `https://music.youtube.com/watch?v=${vid}`,
            playbackType: 'youtube',
            playbackId: vid,
          });
          if (out.length >= limit) return out;
        }
      }
      return out.length > 0 ? out : searchYouTubeWeb(query, limit);
    } catch {
      return searchYouTubeWeb(query, limit);
    }
  }

  async function searchSoundCloud(query: string, limit = 10): Promise<ServerMusicTrack[]> {
    try {
      let clientId = await getSoundCloudClientId();
      if (!clientId) return [];
      const url = (cid: string) =>
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=${limit}&client_id=${cid}`;
      let data: any;
      try {
        data = await fetchJsonWithTimeout(url(clientId), { 'User-Agent': MUSIC_UA });
      } catch {
        clientId = await getSoundCloudClientId(true);
        if (!clientId) return [];
        data = await fetchJsonWithTimeout(url(clientId), { 'User-Agent': MUSIC_UA });
      }
      const list = Array.isArray(data?.collection) ? data.collection : [];
      return list
        .filter((t: any) => t?.permalink_url && t?.title && t?.policy !== 'BLOCK')
        .slice(0, limit)
        .map((t: any) => {
          const isSnippetOnly =
            t.policy === 'SNIP' ||
            (t.monetization_model === 'SUB_HIGH_TIER' && t.policy !== 'ALLOW');
          return {
            id: `soundcloud:${t.id}`,
            title: String(t.title),
            artist: String(t.user?.username || 'SoundCloud Artist'),
            artwork: t.artwork_url
              ? String(t.artwork_url).replace('-large.', '-t500x500.')
              : t.user?.avatar_url
                ? String(t.user.avatar_url).replace('-large.', '-t500x500.')
                : undefined,
            durationSec: Math.round((Number(t.duration) || 0) / 1000),
            source: 'soundcloud' as MusicSource,
            sourceName: 'SoundCloud',
            sourceUrl: String(t.permalink_url),
            playbackType: isSnippetOnly ? ('resolve' as const) : ('soundcloud' as const),
            playbackId: String(t.permalink_url),
          };
        });
    } catch {
      return [];
    }
  }

  async function searchAudius(query?: string, limit = 10): Promise<ServerMusicTrack[]> {
    try {
      const endpoint = query
        ? `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=AtlasMusic`
        : `https://discoveryprovider.audius.co/v1/tracks/trending?time=week&app_name=AtlasMusic`;
      const data = await fetchJsonWithTimeout(endpoint);
      const list = Array.isArray(data?.data) ? data.data : [];
      return list
        .filter((t: any) => t?.id && t?.title)
        .slice(0, limit)
        .map((t: any) => ({
          id: `audius:${t.id}`,
          title: String(t.title),
          artist: String(t.user?.name || t.user?.handle || 'Audius Artist'),
          album: t.genre ? String(t.genre) : undefined,
          artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'] || undefined,
          durationSec: Number(t.duration) || 0,
          source: 'audius' as MusicSource,
          sourceName: 'Audius',
          sourceUrl: t.permalink ? `https://audius.co${t.permalink}` : `https://audius.co/tracks/${t.id}`,
          playbackType: 'audio' as const,
          streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(t.id)}/stream?app_name=AtlasMusic`,
        }));
    } catch {
      return [];
    }
  }

  async function enrichSpotifyArtwork(trackId: string): Promise<string | undefined> {
    if (spotifyArtCache.has(trackId)) return spotifyArtCache.get(trackId);
    try {
      const o = await fetchJsonWithTimeout(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${trackId}`)}`,
        { 'User-Agent': MUSIC_UA },
        4000
      );
      if (o?.thumbnail_url) {
        spotifyArtCache.set(trackId, String(o.thumbnail_url));
        return String(o.thumbnail_url);
      }
    } catch {}
    return undefined;
  }

  async function fetchSpotifyEmbedCollection(kind: 'playlist' | 'album' | 'track', id: string): Promise<{
    name?: string;
    tracks: ServerMusicTrack[];
  }> {
    const html = await fetchTextWithTimeout(
      `https://open.spotify.com/embed/${kind}/${encodeURIComponent(id)}`,
      { 'User-Agent': MUSIC_UA }
    );
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return { tracks: [] };
    const nextData = JSON.parse(m[1]);
    const entity = nextData?.props?.pageProps?.state?.data?.entity;
    if (!entity) return { tracks: [] };

    const defaultCover =
      entity.visualIdentity?.image?.[0]?.url ||
      entity.coverArt?.sources?.[0]?.url ||
      undefined;

    if (kind === 'track') {
      const spId = String(entity.id || id);
      const art = defaultCover || (await enrichSpotifyArtwork(spId));
      return {
        name: entity.name,
        tracks: [
          {
            id: `spotify:${spId}`,
            title: String(entity.name || 'Spotify Track'),
            artist: Array.isArray(entity.artists)
              ? entity.artists.map((a: any) => a.name).filter(Boolean).join(', ')
              : String(entity.subtitle || 'Spotify Artist'),
            artwork: art,
            durationSec: Math.round((Number(entity.duration) || 0) / 1000),
            source: 'spotify',
            sourceName: 'Spotify',
            sourceUrl: `https://open.spotify.com/track/${spId}`,
            playbackType: 'resolve',
            previewUrl: entity.audioPreview?.url ? String(entity.audioPreview.url) : undefined,
          },
        ],
      };
    }

    const list = Array.isArray(entity.trackList) ? entity.trackList : [];
    const tracks: ServerMusicTrack[] = [];
    for (const item of list) {
      const uri = String(item?.uri || '');
      const spId = uri.startsWith('spotify:track:') ? uri.slice('spotify:track:'.length) : '';
      if (!spId || !item?.title) continue;
      tracks.push({
        id: `spotify:${spId}`,
        title: String(item.title),
        artist: String(item.subtitle || 'Spotify Artist').replace(/\u00a0/g, ' '),
        album: entity.name ? String(entity.name) : undefined,
        artwork: spotifyArtCache.get(spId) || defaultCover,
        durationSec: Math.round((Number(item.duration) || 0) / 1000),
        source: 'spotify',
        sourceName: 'Spotify',
        sourceUrl: `https://open.spotify.com/track/${spId}`,
        playbackType: 'resolve',
        previewUrl: item.audioPreview?.url ? String(item.audioPreview.url) : undefined,
      });
    }
    return { name: entity.name ? String(entity.name) : undefined, tracks };
  }

  async function getSpotifyPoolTracks(): Promise<ServerMusicTrack[]> {
    if (cachedSpotifyPlaylists && Date.now() - cachedSpotifyPlaylists.at < 1800_000) {
      return cachedSpotifyPlaylists.tracks;
    }
    const playlistIds = [
      '37i9dQZF1DXcBWIGoYBM5M', // Today's Top Hits
      '37i9dQZEVXbMDoHDwVN2tF', // Top 50 Global
      '37i9dQZF1DWWQRwui0ExPn', // lofi beats
      '37i9dQZF1DX0XUsuxWHRQd', // RapCaviar
      '37i9dQZF1DX1spT6G94GFC', // 80s Hits
    ];
    const results = await Promise.all(
      playlistIds.map((pid) => fetchSpotifyEmbedCollection('playlist', pid).catch(() => ({ tracks: [] })))
    );
    const seen = new Set<string>();
    const combined: ServerMusicTrack[] = [];
    for (const r of results) {
      for (const t of r.tracks) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        combined.push(t);
      }
    }
    // Enrich cover art for top 16 Spotify tracks in background
    Promise.all(
      combined.slice(0, 16).map(async (t) => {
        const spId = t.id.replace('spotify:', '');
        const art = await enrichSpotifyArtwork(spId);
        if (art) t.artwork = art;
      })
    ).catch(() => {});

    cachedSpotifyPlaylists = { at: Date.now(), tracks: combined };
    return combined;
  }

  let spotifyRuntimeConfig: {
    secret: string;
    totpVer: string;
    searchTracksHash: string;
    refreshedAt: number;
  } = {
    secret: ',7/*F("rLJ2oxaKL^f+E1xvP@N',
    totpVer: '61',
    searchTracksHash: 'b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751',
    refreshedAt: 0,
  };
  let cachedSpotifySession: {
    accessToken: string;
    clientToken: string;
    expiresAt: number;
  } | null = null;

  function generateSpotifyTotp(secretStr: string, timestampMs: number): string {
    const transformed = secretStr.split('').map((c, idx) => c.charCodeAt(0) ^ ((idx % 33) + 9));
    const key = Buffer.from(transformed.join(''), 'utf8');
    const counter = Math.floor(timestampMs / 1000 / 30);
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const hmac = crypto.createHmac('sha1', key).update(msg).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);
    return String(code % 1_000_000).padStart(6, '0');
  }

  async function refreshSpotifyRuntimeConfig(): Promise<void> {
    if (Date.now() - spotifyRuntimeConfig.refreshedAt < 300_000) return;
    try {
      const html = await fetchTextWithTimeout('https://open.spotify.com/', { 'User-Agent': MUSIC_UA }, 7000);
      const wpMatch = html.match(/https:\/\/open\.spotifycdn\.com\/cdn\/build\/web-player\/web-player\.[a-f0-9]+\.js/);
      if (wpMatch) {
        const wpJs = await fetchTextWithTimeout(wpMatch[0], { 'User-Agent': MUSIC_UA }, 8000);
        const secMatch = wpJs.match(/\{secret:(?:'([^']+)'|"([^"]+)"),version:(\d+)\}/);
        if (secMatch) {
          spotifyRuntimeConfig.secret = secMatch[1] || secMatch[2];
          spotifyRuntimeConfig.totpVer = secMatch[3];
        }
      }
      const cdnMatch = html.match(/id="__CDN_FILE_URLS__"[^>]*>([^<]+)</);
      if (cdnMatch) {
        const map = JSON.parse(Buffer.from(cdnMatch[1], 'base64').toString('utf8'));
        const searchKey = Object.keys(map).find((k) => /xpui-routes-search\.[a-f0-9]+\.js$/i.test(k));
        if (searchKey && map[searchKey]) {
          const searchJs = await fetchTextWithTimeout(map[searchKey], { 'User-Agent': MUSIC_UA }, 7000);
          const hashMatch = searchJs.match(/"searchTracks","query","([a-f0-9]{64})"/);
          if (hashMatch) {
            spotifyRuntimeConfig.searchTracksHash = hashMatch[1];
          }
        }
      }
      spotifyRuntimeConfig.refreshedAt = Date.now();
    } catch {}
  }

  async function getSpotifyPathfinderAuth(forceRefresh = false): Promise<{
    accessToken: string;
    clientToken: string;
  }> {
    if (!forceRefresh && cachedSpotifySession && Date.now() < cachedSpotifySession.expiresAt - 60_000) {
      return {
        accessToken: cachedSpotifySession.accessToken,
        clientToken: cachedSpotifySession.clientToken,
      };
    }

    if (forceRefresh) {
      await refreshSpotifyRuntimeConfig();
    }

    const st = await fetchJsonWithTimeout(
      'https://open.spotify.com/api/server-time',
      { 'User-Agent': MUSIC_UA },
      5000
    );
    const serverTimeMs = (Number(st?.serverTime) || Math.floor(Date.now() / 1000)) * 1000;
    const params = new URLSearchParams({
      reason: 'init',
      productType: 'web-player',
      totp: generateSpotifyTotp(spotifyRuntimeConfig.secret, Date.now()),
      totpServer: generateSpotifyTotp(spotifyRuntimeConfig.secret, serverTimeMs),
      totpVer: spotifyRuntimeConfig.totpVer,
    });
    const tok = await fetchJsonWithTimeout(
      `https://open.spotify.com/api/token?${params.toString()}`,
      { 'User-Agent': MUSIC_UA, Referer: 'https://open.spotify.com/' },
      6000
    );
    if (!tok?.accessToken || !tok?.clientId) {
      throw new Error('Failed to obtain Spotify session token');
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6000);
    let ctToken = '';
    try {
      const ctRes = await fetch('https://clienttoken.spotify.com/v1/clienttoken', {
        method: 'POST',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': MUSIC_UA,
        },
        body: JSON.stringify({
          client_data: {
            client_version: '1.2.46.25.g7f189073',
            client_id: tok.clientId,
            js_sdk_data: {
              device_brand: 'unknown',
              device_model: 'unknown',
              os: 'windows',
              os_version: 'NT 10.0',
              device_id: `atlas-${Date.now()}`,
              device_type: 'computer',
            },
          },
        }),
      });
      const ctData: any = await ctRes.json();
      ctToken = String(ctData?.granted_token?.token || '');
    } finally {
      clearTimeout(timer);
    }

    if (!ctToken) {
      throw new Error('Failed to obtain Spotify client token');
    }

    cachedSpotifySession = {
      accessToken: String(tok.accessToken),
      clientToken: ctToken,
      expiresAt: Number(tok.accessTokenExpirationTimestampMs) || Date.now() + 1800_000,
    };
    return {
      accessToken: cachedSpotifySession.accessToken,
      clientToken: cachedSpotifySession.clientToken,
    };
  }

  async function searchSpotify(query: string, limit = 15): Promise<ServerMusicTrack[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const executePathfinder = async (forceRefresh: boolean) => {
      const auth = await getSpotifyPathfinderAuth(forceRefresh);
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 7000);
      try {
        const res = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
          method: 'POST',
          signal: ac.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${auth.accessToken}`,
            'client-token': auth.clientToken,
            'app-platform': 'WebPlayer',
            'spotify-app-version': '1.2.46.25.g7f189073',
            'User-Agent': MUSIC_UA,
          },
          body: JSON.stringify({
            variables: {
              searchTerm: cleanQuery,
              offset: 0,
              limit,
              numberOfTopResults: 5,
              includeAudiobooks: false,
              includePreReleases: false,
              includeAuthors: false,
            },
            operationName: 'searchTracks',
            extensions: {
              persistedQuery: {
                version: 1,
                sha256Hash: spotifyRuntimeConfig.searchTracksHash,
              },
            },
          }),
        });
        if (!res.ok) {
          throw new Error(`Spotify Pathfinder HTTP ${res.status}`);
        }
        return await res.json();
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let json: any;
      try {
        json = await executePathfinder(false);
      } catch {
        cachedSpotifySession = null;
        json = await executePathfinder(true);
      }

      const items = json?.data?.searchV2?.tracksV2?.items;
      if (Array.isArray(items) && items.length > 0) {
        const tracks: ServerMusicTrack[] = [];
        for (const entry of items) {
          const d = entry?.item?.data;
          const spId = String(d?.id || '');
          if (!spId || !d?.name) continue;
          const artists = Array.isArray(d.artists?.items)
            ? d.artists.items
                .map((a: any) => a?.profile?.name)
                .filter(Boolean)
                .join(', ')
            : 'Spotify Artist';
          const artSources: any[] = d.albumOfTrack?.coverArt?.sources || [];
          const bestArt =
            artSources.find((s) => Number(s?.width) >= 300)?.url ||
            artSources[0]?.url ||
            undefined;
          if (bestArt) spotifyArtCache.set(spId, bestArt);
          tracks.push({
            id: `spotify:${spId}`,
            title: String(d.name),
            artist: artists || 'Spotify Artist',
            album: d.albumOfTrack?.name ? String(d.albumOfTrack.name) : undefined,
            artwork: bestArt,
            durationSec: Math.round((Number(d.duration?.totalMilliseconds) || 0) / 1000),
            source: 'spotify',
            sourceName: 'Spotify',
            sourceUrl: `https://open.spotify.com/track/${spId}`,
            playbackType: 'resolve',
          });
          if (tracks.length >= limit) break;
        }
        if (tracks.length > 0) return tracks;
      }
    } catch {}

    // Fallback to Spotify playlist pool if live Pathfinder search is temporarily unavailable
    const pool = await getSpotifyPoolTracks().catch(() => []);
    const q = cleanQuery.toLowerCase();
    return pool
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          (t.album || '').toLowerCase().includes(q)
      )
      .slice(0, limit);
  }

  async function searchDeezer(query: string, limit = 8): Promise<ServerMusicTrack[]> {
    try {
      const data = await fetchJsonWithTimeout(
        `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`
      );
      const list = Array.isArray(data?.data) ? data.data : [];
      return list
        .filter((t: any) => t?.id && t?.title)
        .map((t: any) => ({
          id: `deezer:${t.id}`,
          title: String(t.title),
          artist: String(t.artist?.name || 'Deezer Artist'),
          album: t.album?.title ? String(t.album.title) : undefined,
          artwork: t.album?.cover_big || t.album?.cover_medium || undefined,
          durationSec: Number(t.duration) || 0,
          source: 'deezer' as MusicSource,
          sourceName: 'Deezer',
          sourceUrl: String(t.link || `https://www.deezer.com/track/${t.id}`),
          playbackType: 'resolve' as const,
          previewUrl: t.preview ? String(t.preview) : undefined,
        }));
    } catch {
      return [];
    }
  }

  async function searchAppleMusic(query: string, limit = 8): Promise<ServerMusicTrack[]> {
    try {
      const data = await fetchJsonWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`
      );
      const list = Array.isArray(data?.results) ? data.results : [];
      return list
        .filter((t: any) => t?.trackId && t?.trackName)
        .map((t: any) => ({
          id: `apple:${t.trackId}`,
          title: String(t.trackName),
          artist: String(t.artistName || 'Apple Music Artist'),
          album: t.collectionName ? String(t.collectionName) : undefined,
          artwork: t.artworkUrl100 ? String(t.artworkUrl100).replace('100x100bb', '400x400bb') : undefined,
          durationSec: Math.round((Number(t.trackTimeMillis) || 0) / 1000),
          source: 'apple' as MusicSource,
          sourceName: 'Apple Music',
          sourceUrl: String(t.trackViewUrl || 'https://music.apple.com'),
          playbackType: 'resolve' as const,
          previewUrl: t.previewUrl ? String(t.previewUrl) : undefined,
        }));
    } catch {
      return [];
    }
  }

  function interleaveTracks(buckets: ServerMusicTrack[][]): ServerMusicTrack[] {
    const out: ServerMusicTrack[] = [];
    const maxLen = Math.max(0, ...buckets.map((b) => b.length));
    for (let i = 0; i < maxLen; i++) {
      for (const b of buckets) {
        if (b[i]) out.push(b[i]);
      }
    }
    return out;
  }

  app.get('/api/music/discover', async (_req, res) => {
    const cacheKey = '__discover__';
    const hit = musicSearchCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 600_000) {
      return res.json({ tracks: hit.tracks });
    }
    try {
      const [yt, sc, audius, spotifyPool, deezer, apple] = await Promise.all([
        searchYouTubeMusic('official audio synthwave indie chill', 6),
        searchSoundCloud('electronic chillwave synth', 6),
        searchAudius(undefined, 8),
        getSpotifyPoolTracks().catch(() => []),
        searchDeezer('Daft Punk', 5),
        searchAppleMusic('Tame Impala', 5),
      ]);

      const spSlice = spotifyPool.slice(0, 8);
      await Promise.all(
        spSlice.map(async (t) => {
          const spId = t.id.replace('spotify:', '');
          const art = await enrichSpotifyArtwork(spId);
          if (art) t.artwork = art;
        })
      );

      const tracks = interleaveTracks([spSlice, yt, sc, audius, apple, deezer]);
      musicSearchCache.set(cacheKey, { at: Date.now(), tracks });
      return res.json({ tracks });
    } catch {
      return res.json({ tracks: [] });
    }
  });

  app.get('/api/music/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const source = typeof req.query.source === 'string' ? req.query.source.trim().toLowerCase() : 'all';
    if (!q) {
      return res.json({ tracks: [] });
    }
    const cacheKey = `${source}:${q.toLowerCase()}`;
    const hit = musicSearchCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 300_000) {
      return res.json({ tracks: hit.tracks });
    }

    try {
      const tasks: Promise<ServerMusicTrack[]>[] = [];
      if (source === 'all' || source === 'ytmusic' || source === 'youtube') {
        tasks.push(searchYouTubeMusic(q, source === 'all' ? 8 : 15));
      }
      if (source === 'all' || source === 'soundcloud') {
        tasks.push(searchSoundCloud(q, source === 'all' ? 7 : 15));
      }
      if (source === 'all' || source === 'audius') {
        tasks.push(searchAudius(q, source === 'all' ? 6 : 15));
      }
      if (source === 'all' || source === 'spotify') {
        tasks.push(searchSpotify(q, source === 'all' ? 8 : 20));
      }
      if (source === 'all' || source === 'deezer') {
        tasks.push(searchDeezer(q, source === 'all' ? 5 : 12));
      }
      if (source === 'all' || source === 'apple') {
        tasks.push(searchAppleMusic(q, source === 'all' ? 5 : 12));
      }

      const buckets = await Promise.all(tasks);
      const tracks = interleaveTracks(buckets);
      musicSearchCache.set(cacheKey, { at: Date.now(), tracks });
      return res.json({ tracks });
    } catch {
      return res.status(502).json({ error: 'Unable to search music sources right now.' });
    }
  });

  const PLACEHOLDER_ARTIST_NAMES = new Set([
    'spotify',
    'spotify artist',
    'youtube',
    'youtube music',
    'soundcloud',
    'soundcloud artist',
    'apple music',
    'apple music artist',
    'deezer',
    'deezer artist',
    'audius',
    'audius artist',
    'unknown',
    'various artists',
  ]);

  const VERSION_QUALIFIERS = [
    'remix',
    'cover',
    'karaoke',
    'instrumental',
    'slowed',
    'reverb',
    'nightcore',
    'sped up',
    'sped',
    '8d',
    'mashup',
    'reaction',
    'parody',
    'teaser',
    'trailer',
    'snippet',
    'loop',
    '1 hour',
    'acoustic',
    'live',
    'edit',
    'bootleg',
    'flip',
    'rework',
    'type beat',
    'pitched',
    'vip',
    'demo',
    'tribute',
    'ringtone',
  ];

  function hasWholeWordPhrase(normalizedHaystack: string, phrase: string): boolean {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^| )${escaped}(?: |$)`).test(normalizedHaystack);
  }

  function normalizeMusicText(text: string): string {
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function stripMusicNoiseTags(title: string): string {
    return title
      .replace(/\s*[\(\[][^)\]]*(?:official|audio|video|lyric|lyrics|hd|4k|hq|visualizer|feat\.?|ft\.?)[^)\]]*[\)\]]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanArtistForSearch(artist: string): string {
    const trimmed = artist.trim();
    if (!trimmed || PLACEHOLDER_ARTIST_NAMES.has(trimmed.toLowerCase())) return '';
    return trimmed;
  }

  function extractPrimaryArtists(artist: string): string[] {
    const clean = cleanArtistForSearch(artist);
    if (!clean) return [];
    return clean
      .split(/\s*(?:,|&|\/|\bx\b|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)
      .map((a) => normalizeMusicText(a).replace(/(?:vevo|official|topic)$/i, '').trim())
      .filter((a) => a.length >= 2);
  }

  function scoreStreamCandidate(
    candidate: ServerMusicTrack,
    reqTitle: string,
    reqArtist: string,
    expectedDurationSec: number
  ): number {
    const reqBaseNorm = normalizeMusicText(stripMusicNoiseTags(reqTitle)) || normalizeMusicText(reqTitle);
    const reqFullNorm = normalizeMusicText(reqTitle);
    const candTitleFull = normalizeMusicText(candidate.title);
    const candTitleBase = normalizeMusicText(stripMusicNoiseTags(candidate.title)) || candTitleFull;
    const candArtistNorm = normalizeMusicText(candidate.artist).replace(/(?:vevo|official|topic)$/i, '').trim();
    const candCombined = `${candTitleFull} ${candArtistNorm}`.trim();
    const candCombinedCompact = candCombined.replace(/\s+/g, '');

    if (!reqBaseNorm || !candTitleFull) return -999;

    // Strict duration sanity check when expected duration is known
    if (expectedDurationSec > 0 && candidate.durationSec > 0) {
      const ratio = candidate.durationSec / expectedDurationSec;
      if (ratio < 0.45 || ratio > 2.2) {
        return -999;
      }
    }

    let score = 0;

    // 1. Title similarity
    const reqTokens = reqBaseNorm.split(' ').filter((w) => w.length >= 2 || /^\d+$/.test(w));
    if (candTitleBase === reqBaseNorm || candTitleFull === reqBaseNorm) {
      score += 60;
    } else if (candTitleBase.includes(reqBaseNorm) || (candTitleBase.length >= 4 && reqBaseNorm.includes(candTitleBase))) {
      score += 45;
    } else if (reqTokens.length > 0) {
      const candWords = new Set(candTitleFull.split(' '));
      let matched = 0;
      for (const tok of reqTokens) {
        if (candWords.has(tok) || candTitleFull.includes(tok)) matched += 1;
      }
      const coverage = matched / reqTokens.length;
      if (coverage < 0.6) return -999;
      score += Math.round(coverage * 40);
    } else {
      return -999;
    }

    // 2. Penalize unsolicited version qualifiers (covers, edits, bootlegs, slowed, remixes, etc.)
    for (const q of VERSION_QUALIFIERS) {
      const reqWants = hasWholeWordPhrase(reqFullNorm, q);
      const candHas = hasWholeWordPhrase(candTitleFull, q) || hasWholeWordPhrase(candArtistNorm, q);
      if (!reqWants && candHas) {
        score -= 75;
      }
    }

    // 3. Artist match (check candidate artist AND candidate title since YouTube titles include artist)
    const artists = extractPrimaryArtists(reqArtist);
    if (artists.length > 0) {
      let bestArtistMatch = 0;
      for (const a of artists) {
        const aCompact = a.replace(/\s+/g, '');
        if (
          candArtistNorm === a ||
          candArtistNorm.includes(a) ||
          candTitleFull.includes(a) ||
          (aCompact.length >= 4 && candCombinedCompact.includes(aCompact))
        ) {
          bestArtistMatch = Math.max(bestArtistMatch, 45);
          break;
        }
        const aTokens = a.split(' ').filter((w) => w.length >= 2);
        if (aTokens.length > 0) {
          const hits = aTokens.filter((tok) => candCombined.includes(tok)).length;
          if (hits === aTokens.length) {
            bestArtistMatch = Math.max(bestArtistMatch, 35);
          } else if (hits > 0) {
            bestArtistMatch = Math.max(bestArtistMatch, 15);
          }
        }
      }
      if (bestArtistMatch === 0) {
        return -999;
      }
      score += bestArtistMatch;
    }

    // 4. Duration closeness bonus/penalty
    if (expectedDurationSec > 0 && candidate.durationSec > 0) {
      const diff = Math.abs(candidate.durationSec - expectedDurationSec);
      if (diff <= 4) score += 45;
      else if (diff <= 12) score += 30;
      else if (diff <= 22) score += 15;
      else if (diff <= 35) score += 0;
      else if (diff <= 60) score -= 40;
      else return -999;
    }

    // 5. Prefer official album audio / topic / lyric uploads over music videos with long skits
    if (candidate.playbackType === 'youtube') {
      if (candTitleFull.includes('official audio') || candTitleFull.includes('audio') || candTitleFull.includes('lyrics')) {
        score += 14;
      }
      if (candTitleFull.includes('official music video') || candTitleFull.includes('music video')) {
        score -= 10;
      }
    }

    return score;
  }

  const ytEmbeddableCache = new Map<string, { ok: boolean; at: number }>();
  async function isYouTubeEmbeddable(videoId: string): Promise<boolean> {
    const cached = ytEmbeddableCache.get(videoId);
    if (cached && Date.now() - cached.at < 3600_000) {
      return cached.ok;
    }
    try {
      const html = await fetchTextWithTimeout(
        `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`,
        { 'User-Agent': MUSIC_UA, 'Accept-Language': 'en-US,en;q=0.9' },
        3500
      );
      const blocked =
        html.includes('"status":"ERROR"') ||
        html.includes('"status":"UNPLAYABLE"') ||
        html.includes('"status":"LOGIN_REQUIRED"') ||
        html.includes('Playback on other websites has been disabled') ||
        html.includes('Video unavailable');
      const ok = !blocked;
      ytEmbeddableCache.set(videoId, { ok, at: Date.now() });
      return ok;
    } catch {
      return true;
    }
  }

  type ResolvedMusicStreamResult = {
    playbackType: 'audio' | 'youtube' | 'preview';
    playbackId?: string;
    streamUrl?: string;
    durationSec?: number;
  };

  const musicResolveStreamCache = new Map<
    string,
    { at: number; payload: { playbackType: 'audio' | 'youtube'; playbackId?: string; streamUrl?: string; durationSec?: number } }
  >();

  async function resolveMusicStreamCore(opts: {
    title: string;
    artist?: string;
    expectedDurationSec?: number;
    excludeList?: string[];
    skipYt?: boolean;
  }): Promise<ResolvedMusicStreamResult> {
    const title = String(opts.title || '').trim();
    const artist = cleanArtistForSearch(String(opts.artist || '').trim());
    const expectedDurationSec = Math.max(0, Math.round(Number(opts.expectedDurationSec) || 0));
    const excludeList = Array.isArray(opts.excludeList)
      ? opts.excludeList.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const excludeSet = new Set(excludeList);
    const skipYt = Boolean(opts.skipYt);

    if (!title) {
      return { playbackType: 'preview' };
    }

    const cacheKey = `${title.toLowerCase()}|${artist.toLowerCase()}|${expectedDurationSec}|${excludeList.slice().sort().join(',')}|${skipYt ? '1' : '0'}`;
    const cached = musicResolveStreamCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 1800_000) {
      return cached.payload;
    }

    const saveCache = (payload: { playbackType: 'audio' | 'youtube'; playbackId?: string; streamUrl?: string; durationSec?: number }) => {
      if (musicResolveStreamCache.size >= 500) {
        const oldest = musicResolveStreamCache.keys().next().value;
        if (oldest) musicResolveStreamCache.delete(oldest);
      }
      musicResolveStreamCache.set(cacheKey, { at: Date.now(), payload });
      return payload;
    };

    const baseTitle = stripMusicNoiseTags(title) || title;
    const primaryArtist = extractPrimaryArtists(artist)[0] || artist;
    const qPrimary = `${baseTitle} ${primaryArtist}`.trim();

    try {
      const [ytMusicMatches, ytWebAudioMatches, audiusMatches] = await Promise.all([
        skipYt ? Promise.resolve([]) : searchYouTubeMusic(qPrimary, 8),
        skipYt ? Promise.resolve([]) : searchYouTubeWeb(`${qPrimary} official audio`, 8),
        searchAudius(qPrimary, 8),
      ]);

      // 1. Primary resolution: Official YouTube Music Songs + YouTube Audio (prevents Audius DJ bootleg hijacks)
      if (!skipYt) {
        const ytScoreMap = new Map<string, { track: ServerMusicTrack; score: number }>();

        // Official YouTube Music Song matches get +16 official-album preference bonus
        for (const item of ytMusicMatches) {
          if (!item.playbackId || excludeSet.has(item.playbackId)) continue;
          const sc = scoreStreamCandidate(item, baseTitle, artist, expectedDurationSec);
          if (sc >= 45) {
            ytScoreMap.set(item.playbackId, { track: item, score: sc + 16 });
          }
        }

        for (const item of ytWebAudioMatches) {
          if (!item.playbackId || excludeSet.has(item.playbackId)) continue;
          const sc = scoreStreamCandidate(item, baseTitle, artist, expectedDurationSec);
          if (sc >= 45) {
            const existing = ytScoreMap.get(item.playbackId);
            if (!existing || sc > existing.score) {
              ytScoreMap.set(item.playbackId, { track: item, score: sc });
            }
          }
        }

        const rankedYt = Array.from(ytScoreMap.values()).sort((a, b) => b.score - a.score);
        const topCandidates = rankedYt.slice(0, 4);
        const embedChecks = await Promise.all(
          topCandidates.map((c) => isYouTubeEmbeddable(c.track.playbackId!))
        );
        const bestEmbeddableIdx = embedChecks.findIndex((ok) => ok);
        if (bestEmbeddableIdx >= 0) {
          const chosen = topCandidates[bestEmbeddableIdx].track;
          return saveCache({
            playbackType: 'youtube',
            playbackId: chosen.playbackId,
            durationSec: chosen.durationSec,
          });
        }
      }

      // 2. Backup: strictly verified Audius match (no edits/bootlegs, exact artist + title + duration)
      const rankedAudius = audiusMatches
        .filter((t) => Boolean(t.streamUrl))
        .map((t) => ({
          track: t,
          score: scoreStreamCandidate(t, baseTitle, artist, expectedDurationSec),
        }))
        .filter((r) => r.score >= 85)
        .sort((a, b) => b.score - a.score);

      if (rankedAudius.length > 0 && rankedAudius[0].track.streamUrl) {
        return saveCache({
          playbackType: 'audio',
          streamUrl: rankedAudius[0].track.streamUrl,
          durationSec: rankedAudius[0].track.durationSec,
        });
      }

      return { playbackType: 'preview' };
    } catch {
      return { playbackType: 'preview' };
    }
  }

  app.get('/api/music/resolve-stream', async (req, res) => {
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    if (!title) {
      return res.status(400).json({ error: 'Missing track title.' });
    }
    const rawArtist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const expectedDurationSec = Math.max(0, Math.round(Number(req.query.duration) || 0));
    const excludeRaw = typeof req.query.excludeIds === 'string' ? req.query.excludeIds : '';
    const excludeList = excludeRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const skipYt = req.query.skipYoutube === '1';

    const result = await resolveMusicStreamCore({
      title,
      artist: rawArtist,
      expectedDurationSec,
      excludeList,
      skipYt,
    });
    return res.json(result);
  });

  app.get('/api/music/resolve', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ error: 'Paste a song or playlist URL.' });
    }

    try {
      // Spotify URI support (spotify:track:...)
      const spUri = rawUrl.match(/^spotify:(track|album|playlist):([a-zA-Z0-9]+)$/);
      if (spUri) {
        const resCol = await fetchSpotifyEmbedCollection(spUri[1] as 'track' | 'album' | 'playlist', spUri[2]);
        if (!resCol.tracks.length) return res.status(404).json({ error: 'No playable tracks found on that Spotify link.' });
        return res.json({ playlistTitle: resCol.name, tracks: resCol.tracks });
      }

      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();

      // 1. Spotify URL
      if (host.includes('spotify.com')) {
        const m = parsed.pathname.match(/\/(track|album|playlist)\/([a-zA-Z0-9]+)/);
        if (!m) return res.status(400).json({ error: 'Use a Spotify track, album, or playlist link.' });
        const resCol = await fetchSpotifyEmbedCollection(m[1] as 'track' | 'album' | 'playlist', m[2]);
        if (!resCol.tracks.length) return res.status(404).json({ error: 'Could not read tracks from that Spotify link.' });
        return res.json({ playlistTitle: resCol.name, tracks: resCol.tracks });
      }

      // 2. YouTube Music / YouTube URL
      if (host.includes('youtube.com') || host.includes('youtu.be')) {
        let videoId = '';
        if (host.includes('youtu.be')) {
          videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        } else {
          videoId = parsed.searchParams.get('v') || '';
          if (!videoId && parsed.pathname.startsWith('/shorts/')) {
            videoId = parsed.pathname.split('/')[2] || '';
          }
        }
        if (!/^[a-zA-Z0-9_-]{6,15}$/.test(videoId)) {
          return res.status(400).json({ error: 'Invalid YouTube or YouTube Music video link.' });
        }
        const isYtMusic = host.includes('music.youtube.com');
        let title = 'YouTube Track';
        let artist = isYtMusic ? 'YouTube Music' : 'YouTube';
        let artwork = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        try {
          const o = await fetchJsonWithTimeout(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
            { 'User-Agent': MUSIC_UA }
          );
          if (o?.title) title = String(o.title);
          if (o?.author_name) artist = String(o.author_name).replace(/\s*-\s*Topic$/i, '');
          if (o?.thumbnail_url) artwork = String(o.thumbnail_url);
        } catch {}

        const track: ServerMusicTrack = {
          id: `${isYtMusic ? 'ytmusic' : 'youtube'}:${videoId}`,
          title,
          artist,
          artwork,
          durationSec: 0,
          source: isYtMusic ? 'ytmusic' : 'youtube',
          sourceName: isYtMusic ? 'YouTube Music' : 'YouTube',
          sourceUrl: isYtMusic
            ? `https://music.youtube.com/watch?v=${videoId}`
            : `https://www.youtube.com/watch?v=${videoId}`,
          playbackType: 'youtube',
          playbackId: videoId,
        };
        return res.json({ tracks: [track] });
      }

      // 3. SoundCloud URL
      if (host.includes('soundcloud.com')) {
        const cleanUrl = `${parsed.origin}${parsed.pathname}`;
        const o = await fetchJsonWithTimeout(
          `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(cleanUrl)}`,
          { 'User-Agent': MUSIC_UA }
        );
        const track: ServerMusicTrack = {
          id: `soundcloud:${encodeURIComponent(cleanUrl)}`,
          title: String(o?.title || 'SoundCloud Track').replace(/\s+by\s+.+$/i, ''),
          artist: String(o?.author_name || 'SoundCloud Artist'),
          artwork: o?.thumbnail_url ? String(o.thumbnail_url) : undefined,
          durationSec: 0,
          source: 'soundcloud',
          sourceName: 'SoundCloud',
          sourceUrl: cleanUrl,
          playbackType: 'soundcloud',
          playbackId: cleanUrl,
        };
        return res.json({ tracks: [track] });
      }

      // 4. Deezer Track URL
      if (host.includes('deezer.com')) {
        const m = parsed.pathname.match(/\/track\/(\d+)/);
        if (!m) return res.status(400).json({ error: 'Use a Deezer track link (deezer.com/track/...).' });
        const t = await fetchJsonWithTimeout(`https://api.deezer.com/track/${m[1]}`);
        return res.json({
          tracks: [
            {
              id: `deezer:${t.id}`,
              title: String(t.title || 'Deezer Track'),
              artist: String(t.artist?.name || 'Deezer Artist'),
              album: t.album?.title,
              artwork: t.album?.cover_big || t.album?.cover_medium,
              durationSec: Number(t.duration) || 0,
              source: 'deezer',
              sourceName: 'Deezer',
              sourceUrl: String(t.link || rawUrl),
              playbackType: 'resolve',
              previewUrl: t.preview,
            } as ServerMusicTrack,
          ],
        });
      }

      // 5. Apple Music URL
      if (host.includes('music.apple.com')) {
        const idParam = parsed.searchParams.get('i') || parsed.pathname.split('/').pop() || '';
        if (!/^\d+$/.test(idParam)) {
          return res.status(400).json({ error: 'Use an Apple Music song link.' });
        }
        const data = await fetchJsonWithTimeout(`https://itunes.apple.com/lookup?id=${idParam}&entity=song`);
        const t = Array.isArray(data?.results) ? data.results.find((r: any) => r.trackName) : null;
        if (!t) return res.status(404).json({ error: 'Song not found on Apple Music.' });
        return res.json({
          tracks: [
            {
              id: `apple:${t.trackId}`,
              title: String(t.trackName),
              artist: String(t.artistName || 'Apple Music Artist'),
              album: t.collectionName,
              artwork: t.artworkUrl100 ? String(t.artworkUrl100).replace('100x100bb', '400x400bb') : undefined,
              durationSec: Math.round((Number(t.trackTimeMillis) || 0) / 1000),
              source: 'apple',
              sourceName: 'Apple Music',
              sourceUrl: String(t.trackViewUrl || rawUrl),
              playbackType: 'resolve',
              previewUrl: t.previewUrl,
            } as ServerMusicTrack,
          ],
        });
      }

      // 6. Audius URL
      if (host.includes('audius.co')) {
        const resolved = await fetchJsonWithTimeout(
          `https://discoveryprovider.audius.co/v1/resolve?url=${encodeURIComponent(rawUrl)}&app_name=AtlasMusic`
        );
        const t = resolved?.data;
        if (!t || !t.id) return res.status(404).json({ error: 'Track not found on Audius.' });
        return res.json({
          tracks: [
            {
              id: `audius:${t.id}`,
              title: String(t.title || 'Audius Track'),
              artist: String(t.user?.name || t.user?.handle || 'Audius Artist'),
              artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'],
              durationSec: Number(t.duration) || 0,
              source: 'audius',
              sourceName: 'Audius',
              sourceUrl: rawUrl,
              playbackType: 'audio',
              streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(t.id)}/stream?app_name=AtlasMusic`,
            } as ServerMusicTrack,
          ],
        });
      }

      // 7. Direct Audio File (.mp3 / .ogg / .wav / .m4a / .flac)
      if (/\.(mp3|ogg|wav|m4a|flac|aac|webm)(\?|$)/i.test(rawUrl)) {
        const fname = decodeURIComponent(parsed.pathname.split('/').pop() || 'Audio Track').replace(/\.[^.]+$/, '');
        return res.json({
          tracks: [
            {
              id: `direct:${encodeURIComponent(rawUrl)}`,
              title: fname || 'Direct Audio',
              artist: parsed.hostname,
              durationSec: 0,
              source: 'direct',
              sourceName: parsed.hostname,
              sourceUrl: rawUrl,
              playbackType: 'audio',
              streamUrl: rawUrl,
            } as ServerMusicTrack,
          ],
        });
      }

      return res.status(400).json({
        error: 'Supported links: YouTube Music, YouTube, Spotify, SoundCloud, Audius, Apple Music, Deezer, or direct audio URLs.',
      });
    } catch (err: any) {
      return res.status(422).json({ error: err?.message || 'Could not resolve that music link.' });
    }
  });

  // ============================================================================
  // AMETHYST MULTI-SOURCE GAME CATALOG & ALLOWLISTED PROXIES (/api/catalog/*)
  // Sources: Truffled, GN-Math, Selenite, 3kh0
  // ============================================================================
  type CatalogSourceId = 'truffled' | 'gnmath' | 'selenite' | '3kh0';

  const CATALOG_CACHE_TTL_MS = 20 * 60 * 1000;
  const TRUFFLED_ORIGIN = 'https://truffled.lol';
  const TRUFFLED_CATALOG_URL = `${TRUFFLED_ORIGIN}/js/json/g.json`;
  const GNMATH_CATALOG_URL = 'https://gn-math.github.io/assets/zones.json';
  const GNMATH_CATALOG_FALLBACK_URL = 'https://raw.githack.com/gn-math/assets/main/zones.json';
  const GNMATH_COVER_BASE = 'https://raw.githubusercontent.com/gn-math/covers/main';
  const GNMATH_HTML_BASE = 'https://gn-math.github.io/html';
  const SELENITE_CATALOG_URL = 'https://raw.githubusercontent.com/selenite-cc/selenite-old/main/games.json';
  const SELENITE_PAGES_BASE = 'https://selenite-cc.github.io/selenite-old';
  const THREEKH0_CATALOG_URL = 'https://raw.githubusercontent.com/3kh0/3kh0-lite/main/config/games.json';
  const THREEKH0_PAGES_BASE = 'https://3kh0.github.io';

  const SOURCE_LABELS: Record<CatalogSourceId, string> = {
    truffled: 'Truffled',
    gnmath: 'GN-Math',
    selenite: 'Selenite',
    '3kh0': '3kh0',
  };

  const TRUFFLED_POPULAR_NAMES = new Set([
    'geometry dash, webport',
    '60 seconds, webport',
    'retro bowl',
    'brotato paws and claws, webport',
    'balatro, webport',
    'balatro modded, webport',
    'hollow knight, webport',
    'undertale',
    'ultrakill, webport',
    'cuphead, webport',
    '1v1.lol',
    '2048',
    '10 minutes till dawn',
    '20 minutes till dawn',
    'slope',
    'minecraft',
    'fnaf',
    'drift boss',
    'bitlife',
    'cookie clicker',
    'subwaysurfers',
    'subway surfers',
    'the binding of issac: rebirth, webport',
    'ovo',
    'bowmasters',
    'basket random',
    'drive mad',
    'bitlife',
    'tunnel rush',
  ]);

  interface UnifiedCatalogItem {
    id: string;
    name: string;
    url: string;
    proxyPath?: string;
    thumbnail: string;
    thumbnailProxyUrl: string;
    frameType: 'iframe' | 'unity' | 'proxy';
    source: CatalogSourceId;
    sourceName: string;
    category: string;
    tags: string[];
    altNames: string[];
    genre: string;
    isExternal: boolean;
    isWebport: boolean;
    jspi: boolean;
    popular: boolean;
    launchMode: 'direct' | 'proxy';
  }

  interface CatalogSourceCache {
    items: UnifiedCatalogItem[];
    updatedAt: number;
  }

  const catalogSourceCaches = new Map<CatalogSourceId, CatalogSourceCache>();

  const MIME_BY_EXT: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.avif': 'image/avif',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.unityweb': 'application/octet-stream',
    '.data': 'application/octet-stream',
    '.bin': 'application/octet-stream',
  };

  function guessMimeType(pathname: string, upstreamCt: string): string {
    const ext = path.extname(pathname.split('?')[0]).toLowerCase();
    const cleanUpstream = (upstreamCt || '').toLowerCase();
    if (!cleanUpstream || cleanUpstream.startsWith('text/plain') || cleanUpstream === 'application/octet-stream') {
      if (MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
    }
    return upstreamCt || MIME_BY_EXT[ext] || 'application/octet-stream';
  }

  function resolveSafeTruffledUrl(rawPath: string): URL | null {
    if (!rawPath || typeof rawPath !== 'string') return null;
    if (rawPath.includes('\0') || rawPath.includes('\\')) return null;
    const trimmed = rawPath.trim();
    if (trimmed.startsWith('//')) return null;
    try {
      const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      const parsed = new URL(normalized, TRUFFLED_ORIGIN);
      if (parsed.protocol !== 'https:' || parsed.origin !== TRUFFLED_ORIGIN) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function resolveSafeSourceUrl(source: CatalogSourceId, rawPath: string): URL | null {
    if (!rawPath || typeof rawPath !== 'string') return null;
    if (rawPath.includes('\0') || rawPath.includes('\\')) return null;
    const trimmed = rawPath.trim();
    if (trimmed.startsWith('//')) return null;
    try {
      if (source === 'truffled') {
        const parsed = resolveSafeTruffledUrl(trimmed);
        if (!parsed) return null;
        if (!/^\/(games|gamefile|js|css|png|img|images|unity|assets|wasm|data|roms|emu|fonts|audio|favicon)/i.test(parsed.pathname)) {
          return null;
        }
        return parsed;
      }
      if (source === 'gnmath') {
        const rel = trimmed.replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return null;
        const parsed = new URL(`${GNMATH_HTML_BASE}/${rel}`);
        if (
          parsed.protocol !== 'https:' ||
          parsed.origin !== 'https://gn-math.github.io' ||
          !parsed.pathname.startsWith('/html/')
        ) {
          return null;
        }
        return parsed;
      }
      if (source === 'selenite') {
        const rel = trimmed.replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return null;
        const parsed = new URL(`${SELENITE_PAGES_BASE}/${rel}`);
        if (
          parsed.protocol !== 'https:' ||
          parsed.origin !== 'https://selenite-cc.github.io' ||
          !parsed.pathname.startsWith('/selenite-old/')
        ) {
          return null;
        }
        return parsed;
      }
      if (source === '3kh0') {
        const rel = trimmed.replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return null;
        const parsed = new URL(`${THREEKH0_PAGES_BASE}/${rel}`);
        if (
          parsed.protocol !== 'https:' ||
          parsed.origin !== 'https://3kh0.github.io'
        ) {
          return null;
        }
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  function resolveSafeThumbUrl(source: CatalogSourceId, rawPath: string): URL | null {
    if (!rawPath || typeof rawPath !== 'string') return null;
    if (rawPath.includes('\0') || rawPath.includes('\\')) return null;
    const trimmed = rawPath.trim();
    if (trimmed.startsWith('//')) return null;
    try {
      if (source === 'truffled') {
        const parsed = resolveSafeTruffledUrl(trimmed);
        if (!parsed || !/^\/(png|img|images|games|favicon|assets)\//i.test(parsed.pathname)) return null;
        return parsed;
      }
      if (source === 'gnmath') {
        const rel = trimmed.replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return null;
        const parsed = new URL(`${GNMATH_COVER_BASE}/${rel}`);
        if (
          parsed.protocol !== 'https:' ||
          parsed.origin !== 'https://raw.githubusercontent.com' ||
          !parsed.pathname.startsWith('/gn-math/covers/main/')
        ) {
          return null;
        }
        return parsed;
      }
      if (source === 'selenite') {
        const rel = trimmed.replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return null;
        const parsed = new URL(`${SELENITE_PAGES_BASE}/${rel}`);
        if (
          parsed.protocol !== 'https:' ||
          parsed.origin !== 'https://selenite-cc.github.io' ||
          !parsed.pathname.startsWith('/selenite-old/')
        ) {
          return null;
        }
        return parsed;
      }
      if (source === '3kh0') {
        const rel = trimmed.replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return null;
        const parsed = new URL(`${THREEKH0_PAGES_BASE}/${rel}`);
        if (parsed.protocol !== 'https:' || parsed.origin !== 'https://3kh0.github.io') return null;
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  function isSafeExternalHttpUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  function inferGameGenre(name: string, tags: string[], frameType: string): string {
    const hay = `${name} ${tags.join(' ')}`.toLowerCase();
    if (/soccer|football|basket|baseball|golf|bowl|hockey|tennis|racing|drift|moto|bike|car|drive|slope|skate|parkour|run\b/.test(hay)) {
      return 'Sports';
    }
    if (/puzzle|2048|chess|sudoku|tetris|word|match|portal|escape|block|merge|mine\s*sweeper|crossword|checkers|uno|solitaire/.test(hay)) {
      return 'Puzzle';
    }
    if (/tower|bloons|defense|craft|tycoon|clicker|idle|sim|manager|kingdom|strategy|ages|empire|balatro|cards|deal or no|bitlife/.test(hay)) {
      return 'Strategy';
    }
    if (/isaac|issac|rogue|hades|brotato|dawn|binding|enter the|slay|dead cells|spelunky/.test(hay)) {
      return 'Roguelike';
    }
    if (/retro|mario|sonic|pokemon|zelda|nes|snes|gba|nds|n64|psp|ps1|doom|quake|pac|galaga|atari|8-?bit|papas|papa's|bloons td|flappy/.test(hay)) {
      return 'Retro';
    }
    if (/tale|hollow|adventure|quest|story|60 seconds|fnaf|horror|granny|celeste|cuphead|terraria|minecraft|stardew|five nights|baldi/.test(hay)) {
      return 'Adventure';
    }
    if (frameType === 'unity' || /shoot|gun|kill|zombie|battle|fight|1v1|combat|ultra|ninja|sniper|war|brawl|action|dash|ovo|stick|arena|space/.test(hay)) {
      return 'Action';
    }
    return 'Arcade';
  }

  function makeCatalogId(source: CatalogSourceId, url: string): string {
    return `${source}-${crypto.createHash('sha1').update(`${source}:${url}`).digest('hex').slice(0, 12)}`;
  }

  async function fetchJsonForCatalog(url: string): Promise<any> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 14000);
    try {
      const resp = await fetch(url, {
        signal: ac.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/json,text/plain,*/*',
        },
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const text = await resp.text();
      return JSON.parse(text);
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadTruffledSource(forceRefresh = false): Promise<CatalogSourceCache> {
    const cached = catalogSourceCaches.get('truffled');
    if (!forceRefresh && cached && Date.now() - cached.updatedAt < CATALOG_CACHE_TTL_MS) return cached;

    try {
      const data = await fetchJsonForCatalog(TRUFFLED_CATALOG_URL);
      const rawList: any[] = Array.isArray(data?.games) ? data.games : [];
      const seen = new Set<string>();
      const items: UnifiedCatalogItem[] = [];

      for (const raw of rawList) {
        if (!raw || typeof raw.name !== 'string' || typeof raw.url !== 'string') continue;
        const name = raw.name.trim();
        const rawUrl = raw.url.trim();
        if (!name || !rawUrl) continue;

        let fullUrl = '';
        let proxyPath: string | undefined;
        let isExternal = false;

        if (/^https?:\/\//i.test(rawUrl)) {
          if (!isSafeExternalHttpUrl(rawUrl)) continue;
          const parsedExt = new URL(rawUrl);
          if (parsedExt.origin === TRUFFLED_ORIGIN) {
            fullUrl = parsedExt.toString();
            proxyPath = `/api/catalog/proxy/truffled${parsedExt.pathname}${parsedExt.search}`;
          } else {
            fullUrl = parsedExt.toString();
            isExternal = true;
          }
        } else {
          const safeUrl = resolveSafeTruffledUrl(rawUrl);
          if (!safeUrl) continue;
          fullUrl = safeUrl.toString();
          proxyPath = `/api/catalog/proxy/truffled${safeUrl.pathname}${safeUrl.search}`;
        }

        const dedupeKey = fullUrl.toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const rawThumb = typeof raw.thumbnail === 'string' ? raw.thumbnail.trim() : '';
        let thumbnail = '';
        let thumbnailProxyUrl = '';
        if (rawThumb) {
          if (/^https?:\/\//i.test(rawThumb)) {
            if (isSafeExternalHttpUrl(rawThumb)) {
              const parsedThumb = new URL(rawThumb);
              thumbnail = parsedThumb.toString();
              if (parsedThumb.origin === TRUFFLED_ORIGIN) {
                thumbnailProxyUrl = `/api/catalog/thumb?s=truffled&p=${encodeURIComponent(parsedThumb.pathname)}`;
              }
            }
          } else {
            const safeThumb = resolveSafeThumbUrl('truffled', rawThumb);
            if (safeThumb) {
              thumbnail = safeThumb.toString();
              thumbnailProxyUrl = `/api/catalog/thumb?s=truffled&p=${encodeURIComponent(safeThumb.pathname)}`;
            }
          }
        }

        const rawFt = String(raw.frameType || 'iframe').toLowerCase();
        const frameType: 'iframe' | 'unity' | 'proxy' =
          rawFt === 'proxy'
            ? 'proxy'
            : rawFt === 'unity' || rawFt === 'untiy' || rawFt === 'unityframe'
              ? 'unity'
              : 'iframe';

        const tags = Array.isArray(raw.tags)
          ? raw.tags.filter((t: any): t is string => typeof t === 'string' && t.trim().length > 0).map((t: string) => t.trim().toLowerCase())
          : [];
        const altNames = Array.isArray(raw.altNames)
          ? raw.altNames.filter((t: any): t is string => typeof t === 'string' && t.trim().length > 0).map((t: string) => t.trim())
          : [];

        const isWebport = tags.includes('webport') || /\bwebport\b/i.test(name);
        const category =
          raw.category === 'proxied' || frameType === 'proxy'
            ? 'proxied'
            : isWebport
              ? 'webport'
              : frameType === 'unity'
                ? 'unity'
                : 'arcade';

        const nameLower = name.toLowerCase();
        const popular =
          TRUFFLED_POPULAR_NAMES.has(nameLower) ||
          altNames.some((a: string) => TRUFFLED_POPULAR_NAMES.has(a.toLowerCase()));

        items.push({
          id: makeCatalogId('truffled', fullUrl),
          name,
          url: fullUrl,
          proxyPath,
          thumbnail,
          thumbnailProxyUrl,
          frameType,
          source: 'truffled',
          sourceName: SOURCE_LABELS.truffled,
          category,
          tags,
          altNames,
          genre: inferGameGenre(name, tags, frameType),
          isExternal,
          isWebport,
          jspi: Boolean(raw.jspi),
          popular,
          launchMode: isExternal || frameType === 'proxy' ? 'proxy' : 'direct',
        });
      }

      const next: CatalogSourceCache = { items, updatedAt: Date.now() };
      catalogSourceCaches.set('truffled', next);
      return next;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  }

  async function loadGnMathSource(forceRefresh = false): Promise<CatalogSourceCache> {
    const cached = catalogSourceCaches.get('gnmath');
    if (!forceRefresh && cached && Date.now() - cached.updatedAt < CATALOG_CACHE_TTL_MS) return cached;

    try {
      let data: any;
      try {
        data = await fetchJsonForCatalog(GNMATH_CATALOG_URL);
      } catch {
        data = await fetchJsonForCatalog(GNMATH_CATALOG_FALLBACK_URL);
      }
      const rawList: any[] = Array.isArray(data) ? data : [];
      const seen = new Set<string>();
      const items: UnifiedCatalogItem[] = [];

      for (const raw of rawList) {
        if (!raw || typeof raw.name !== 'string' || typeof raw.url !== 'string') continue;
        // Skip Discord/comment promo entries (id < 0 or discord links)
        if (typeof raw.id === 'number' && raw.id < 0) continue;
        const name = raw.name.trim();
        const rawUrl = raw.url.trim();
        if (!name || !rawUrl || /discord\.gg|suggest games/i.test(`${name} ${rawUrl}`)) continue;

        let fullUrl = '';
        let proxyPath: string | undefined;
        let isExternal = false;

        if (rawUrl.includes('{HTML_URL}/')) {
          const rel = rawUrl.split('{HTML_URL}/')[1].replace(/^\/+/, '');
          const safe = resolveSafeSourceUrl('gnmath', rel);
          if (!safe) continue;
          fullUrl = safe.toString();
          proxyPath = `/api/catalog/proxy/gnmath/${rel}`;
        } else if (/^https?:\/\//i.test(rawUrl)) {
          if (!isSafeExternalHttpUrl(rawUrl)) continue;
          fullUrl = rawUrl;
          isExternal = true;
        } else {
          continue;
        }

        const dedupeKey = fullUrl.toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        let thumbnail = '';
        let thumbnailProxyUrl = '';
        const rawCover = typeof raw.cover === 'string' ? raw.cover.trim() : '';
        if (rawCover.includes('{COVER_URL}/')) {
          const relCover = rawCover.split('{COVER_URL}/')[1].replace(/^\/+/, '');
          const safeCover = resolveSafeThumbUrl('gnmath', relCover);
          if (safeCover) {
            thumbnail = safeCover.toString();
            thumbnailProxyUrl = `/api/catalog/thumb?s=gnmath&p=${encodeURIComponent(relCover)}`;
          }
        } else if (/^https?:\/\//i.test(rawCover) && isSafeExternalHttpUrl(rawCover)) {
          thumbnail = rawCover;
        }

        const authorTag = typeof raw.author === 'string' && raw.author.trim() ? [raw.author.trim()] : [];
        const popular = TRUFFLED_POPULAR_NAMES.has(name.toLowerCase());

        items.push({
          id: makeCatalogId('gnmath', fullUrl),
          name,
          url: proxyPath || fullUrl,
          proxyPath,
          thumbnail,
          thumbnailProxyUrl,
          frameType: 'iframe',
          source: 'gnmath',
          sourceName: SOURCE_LABELS.gnmath,
          category: 'arcade',
          tags: [...authorTag, 'single-file'],
          altNames: [],
          genre: inferGameGenre(name, authorTag, 'iframe'),
          isExternal,
          isWebport: /\bport\b|\bwebport\b/i.test(name),
          jspi: false,
          popular,
          // GN-Math HTML files are hosted on raw.githubusercontent.com (text/plain), so serve via our allowlisted HTML proxy
          launchMode: isExternal ? 'proxy' : 'proxy',
        });
      }

      const next: CatalogSourceCache = { items, updatedAt: Date.now() };
      catalogSourceCaches.set('gnmath', next);
      return next;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  }

  async function loadSeleniteSource(forceRefresh = false): Promise<CatalogSourceCache> {
    const cached = catalogSourceCaches.get('selenite');
    if (!forceRefresh && cached && Date.now() - cached.updatedAt < CATALOG_CACHE_TTL_MS) return cached;

    try {
      const data = await fetchJsonForCatalog(SELENITE_CATALOG_URL);
      const rawList: any[] = Array.isArray(data) ? data : [];
      const seen = new Set<string>();
      const items: UnifiedCatalogItem[] = [];

      for (const raw of rawList) {
        if (!raw || typeof raw.name !== 'string' || typeof raw.directory !== 'string') continue;
        const name = raw.name.trim();
        const dir = raw.directory.trim().replace(/^\/+|\/+$/g, '');
        if (!name || !dir || dir.includes('..')) continue;

        const relEntry = `${dir}/index.html`;
        const safeUrl = resolveSafeSourceUrl('selenite', relEntry);
        if (!safeUrl) continue;
        const fullUrl = safeUrl.toString();

        const dedupeKey = fullUrl.toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const imgRel =
          typeof raw.image === 'string' && raw.image.trim()
            ? `${dir}/${raw.image.trim().replace(/^\/+/, '')}`
            : '';
        let thumbnail = '';
        let thumbnailProxyUrl = '';
        if (imgRel) {
          const safeThumb = resolveSafeThumbUrl('selenite', imgRel);
          if (safeThumb) {
            thumbnail = safeThumb.toString();
            thumbnailProxyUrl = `/api/catalog/thumb?s=selenite&p=${encodeURIComponent(imgRel)}`;
          }
        }

        const recommended = String(raw.recommended || '') === '1';
        const popular = recommended || TRUFFLED_POPULAR_NAMES.has(name.toLowerCase());

        items.push({
          id: makeCatalogId('selenite', fullUrl),
          name,
          url: fullUrl,
          proxyPath: `/api/catalog/proxy/selenite/${relEntry}`,
          thumbnail,
          thumbnailProxyUrl,
          frameType: 'iframe',
          source: 'selenite',
          sourceName: SOURCE_LABELS.selenite,
          category: recommended ? 'recommended' : 'arcade',
          tags: recommended ? ['featured'] : [],
          altNames: [],
          genre: inferGameGenre(name, [], 'iframe'),
          isExternal: false,
          isWebport: false,
          jspi: false,
          popular,
          launchMode: 'direct',
        });
      }

      const next: CatalogSourceCache = { items, updatedAt: Date.now() };
      catalogSourceCaches.set('selenite', next);
      return next;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  }

  async function load3kh0Source(forceRefresh = false): Promise<CatalogSourceCache> {
    const cached = catalogSourceCaches.get('3kh0');
    if (!forceRefresh && cached && Date.now() - cached.updatedAt < CATALOG_CACHE_TTL_MS) return cached;

    try {
      const data = await fetchJsonForCatalog(THREEKH0_CATALOG_URL);
      const rawList: any[] = Array.isArray(data) ? data : [];
      const seen = new Set<string>();
      const items: UnifiedCatalogItem[] = [];

      for (const raw of rawList) {
        if (!raw || typeof raw.title !== 'string' || typeof raw.link !== 'string') continue;
        const name = raw.title.trim();
        const rel = raw.link.trim().replace(/^\/+/, '');
        if (!name || !rel || rel.includes('..')) continue;

        const safeUrl = resolveSafeSourceUrl('3kh0', rel);
        if (!safeUrl) continue;
        const fullUrl = safeUrl.toString();

        const dedupeKey = fullUrl.toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const imgRel = typeof raw.imgSrc === 'string' ? raw.imgSrc.trim().replace(/^\/+/, '') : '';
        let thumbnail = '';
        let thumbnailProxyUrl = '';
        if (imgRel) {
          const safeThumb = resolveSafeThumbUrl('3kh0', imgRel);
          if (safeThumb) {
            thumbnail = safeThumb.toString();
            thumbnailProxyUrl = `/api/catalog/thumb?s=3kh0&p=${encodeURIComponent(imgRel)}`;
          }
        }

        const popular = TRUFFLED_POPULAR_NAMES.has(name.toLowerCase());

        items.push({
          id: makeCatalogId('3kh0', fullUrl),
          name,
          url: fullUrl,
          proxyPath: `/api/catalog/proxy/3kh0/${rel}`,
          thumbnail,
          thumbnailProxyUrl,
          frameType: 'iframe',
          source: '3kh0',
          sourceName: SOURCE_LABELS['3kh0'],
          category: 'arcade',
          tags: ['classic'],
          altNames: [],
          genre: inferGameGenre(name, [], 'iframe'),
          isExternal: false,
          isWebport: false,
          jspi: false,
          popular,
          launchMode: 'direct',
        });
      }

      const next: CatalogSourceCache = { items, updatedAt: Date.now() };
      catalogSourceCaches.set('3kh0', next);
      return next;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  }

  // Unified multi-source catalog endpoint
  app.get('/api/catalog/all', async (req, res) => {
    const refresh = req.query.refresh === '1';
    const [truffledRes, gnmathRes, seleniteRes, threekh0Res] = await Promise.allSettled([
      loadTruffledSource(refresh),
      loadGnMathSource(refresh),
      loadSeleniteSource(refresh),
      load3kh0Source(refresh),
    ]);

    const sources: { id: CatalogSourceId; label: string; count: number; ok: boolean }[] = [
      {
        id: 'truffled',
        label: SOURCE_LABELS.truffled,
        count: truffledRes.status === 'fulfilled' ? truffledRes.value.items.length : 0,
        ok: truffledRes.status === 'fulfilled',
      },
      {
        id: 'gnmath',
        label: SOURCE_LABELS.gnmath,
        count: gnmathRes.status === 'fulfilled' ? gnmathRes.value.items.length : 0,
        ok: gnmathRes.status === 'fulfilled',
      },
      {
        id: 'selenite',
        label: SOURCE_LABELS.selenite,
        count: seleniteRes.status === 'fulfilled' ? seleniteRes.value.items.length : 0,
        ok: seleniteRes.status === 'fulfilled',
      },
      {
        id: '3kh0',
        label: SOURCE_LABELS['3kh0'],
        count: threekh0Res.status === 'fulfilled' ? threekh0Res.value.items.length : 0,
        ok: threekh0Res.status === 'fulfilled',
      },
    ];

    const items: UnifiedCatalogItem[] = [
      ...(truffledRes.status === 'fulfilled' ? truffledRes.value.items : []),
      ...(gnmathRes.status === 'fulfilled' ? gnmathRes.value.items : []),
      ...(seleniteRes.status === 'fulfilled' ? seleniteRes.value.items : []),
      ...(threekh0Res.status === 'fulfilled' ? threekh0Res.value.items : []),
    ];

    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      total: items.length,
      updatedAt: Date.now(),
      sources,
      items,
    });
  });

  // Backwards-compatible Truffled catalog endpoint
  app.get('/api/truffled/catalog', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const { items, updatedAt } = await loadTruffledSource(refresh);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.json({ source: TRUFFLED_ORIGIN, total: items.length, updatedAt, items });
    } catch (err: any) {
      console.error('Truffled catalog fetch error:', err?.message || err);
      return res.status(502).json({ error: 'Unable to reach Truffled game catalog right now.' });
    }
  });

  // Allowlisted thumbnail proxy for all 4 game sources
  const handleCatalogThumb = async (source: CatalogSourceId, rawPath: string, res: express.Response) => {
    const safeUrl = resolveSafeThumbUrl(source, rawPath);
    if (!safeUrl) {
      return res.status(400).send('Invalid thumbnail path.');
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        signal: ac.signal,
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8',
        },
      });
      if (!upstream.ok) {
        return res.status(upstream.status).end();
      }
      const guessed = guessMimeType(safeUrl.pathname, upstream.headers.get('content-type') || '');
      if (!guessed.toLowerCase().startsWith('image/')) {
        return res.status(415).end();
      }
      res.setHeader('Content-Type', guessed);
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      const len = upstream.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);
      if (upstream.body) {
        // @ts-ignore: Readable.fromWeb supports web ReadableStream
        return Readable.fromWeb(upstream.body as any).pipe(res);
      }
      return res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch {
      return res.status(502).end();
    } finally {
      clearTimeout(timer);
    }
  };

  app.get('/api/catalog/thumb', (req, res) => {
    const rawSource = String(req.query.s || '').toLowerCase() as CatalogSourceId;
    const rawPath = typeof req.query.p === 'string' ? req.query.p : '';
    if (!(rawSource in SOURCE_LABELS)) {
      return res.status(400).send('Invalid source.');
    }
    return handleCatalogThumb(rawSource, rawPath, res);
  });

  app.get('/api/truffled/thumb', (req, res) => {
    const rawPath = typeof req.query.p === 'string' ? req.query.p : '';
    return handleCatalogThumb('truffled', rawPath, res);
  });

  // Allowlisted reverse-proxy tunnel for all 4 game sources
  const handleCatalogProxy = async (
    source: CatalogSourceId,
    prefix: string,
    req: express.Request,
    res: express.Response
  ) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).send('Method not allowed.');
    }

    const rawRemainder = req.originalUrl.startsWith(prefix)
      ? req.originalUrl.slice(prefix.length)
      : req.url;

    const safeUrl = resolveSafeSourceUrl(source, rawRemainder || '');
    if (!safeUrl) {
      return res.status(400).send('Invalid game asset path.');
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 20000);
    try {
      const forwardHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: String(req.headers.accept || '*/*'),
        'Accept-Language': 'en-US,en;q=0.9',
      };
      if (req.headers.range) {
        forwardHeaders.Range = String(req.headers.range);
      }

      const upstream = await fetch(safeUrl.toString(), {
        method: req.method,
        signal: ac.signal,
        redirect: 'manual',
        headers: forwardHeaders,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (location) {
          try {
            const resolvedLoc = new URL(location, safeUrl.toString());
            if (resolvedLoc.origin === safeUrl.origin) {
              let nextPath = resolvedLoc.pathname;
              if (source === 'selenite' && nextPath.startsWith('/selenite-old/')) {
                nextPath = nextPath.slice('/selenite-old'.length);
              } else if (source === 'gnmath' && nextPath.startsWith('/html/')) {
                nextPath = nextPath.slice('/html'.length);
              }
              return res.redirect(upstream.status, `${prefix}${nextPath}${resolvedLoc.search}`);
            }
          } catch {}
        }
        return res.status(502).send('Blocked cross-origin redirect.');
      }

      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      const contentType = guessMimeType(safeUrl.pathname, upstream.headers.get('content-type') || '');
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      if (req.method === 'HEAD') {
        const len = upstream.headers.get('content-length');
        if (len) res.setHeader('Content-Length', len);
        return res.end();
      }

      if (contentType.toLowerCase().includes('text/html')) {
        res.setHeader('Cache-Control', 'public, max-age=900, stale-while-revalidate=3600');
        let html = await upstream.text();
        if (source === 'truffled') {
          html = html.replace(
            /((?:src|href|action|poster|data-src)\s*=\s*['"])\/(games|gamefile|js|css|png|img|images|unity|assets|wasm|data|fonts|audio|favicon)/gi,
            `$1${prefix}/$2`
          );
        }
        return res.send(html);
      }

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');

      if (upstream.body) {
        // @ts-ignore: Readable.fromWeb supports web ReadableStream
        return Readable.fromWeb(upstream.body as any).pipe(res);
      }
      return res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (err: any) {
      if (res.headersSent) return;
      console.error('Catalog proxy error:', source, safeUrl.pathname, err?.message || err);
      return res.status(502).send('Could not load game asset right now.');
    } finally {
      clearTimeout(timer);
    }
  };

  app.use('/api/catalog/proxy/:source', (req, res) => {
    const rawSource = String(req.params.source || '').toLowerCase() as CatalogSourceId;
    if (!(rawSource in SOURCE_LABELS)) {
      return res.status(400).send('Unknown game source.');
    }
    return handleCatalogProxy(rawSource, `/api/catalog/proxy/${rawSource}`, req, res);
  });

  app.use('/api/truffled/proxy', (req, res) => {
    return handleCatalogProxy('truffled', '/api/truffled/proxy', req, res);
  });

  // ============================================================================
  // AMETHYST LITE STANDALONE HTML EXPORTER (POST /api/export-lite-html)
  // Generates a stripped-down, self-contained single HTML file containing only
  // the Amethyst logo/theme and the user's selected games.
  // ============================================================================
  interface ExportGameInput {
    id?: string;
    title?: string;
    url?: string;
    proxyPath?: string;
    thumbnail?: string;
    fallbackThumbnail?: string;
    source?: string;
    sourceName?: string;
    genre?: string;
  }

  interface ExportedGameRecord {
    id: string;
    title: string;
    sourceName: string;
    genre: string;
    thumbnailData: string;
    mode: 'embedded' | 'online-assets' | 'link';
    embeddedHtmlBase64?: string;
    launchUrl?: string;
  }

  interface ExportTrackInput {
    id?: string;
    title?: string;
    artist?: string;
    artwork?: string;
    durationSec?: number;
    source?: string;
    sourceName?: string;
    sourceUrl?: string;
    playbackType?: string;
    playbackId?: string;
    streamUrl?: string;
    previewUrl?: string;
  }

  interface ExportedTrackRecord {
    id: string;
    title: string;
    artist: string;
    artwork: string;
    durationSec: number;
    sourceName: string;
    playbackType: 'youtube' | 'audio' | 'soundcloud';
    playbackId?: string;
    streamUrl?: string;
    trackUrl?: string;
    isPreview?: boolean;
  }

  function sanitizeYouTubeIdLite(raw?: string): string {
    const val = String(raw || '').trim();
    return /^[a-zA-Z0-9_-]{6,15}$/.test(val) ? val : '';
  }

  function sanitizeSoundCloudUrlLite(raw?: string): string {
    const val = String(raw || '').trim();
    if (!val) return '';
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'soundcloud.com' ||
        host === 'www.soundcloud.com' ||
        host === 'm.soundcloud.com' ||
        host === 'on.soundcloud.com'
      ) {
        parsed.protocol = 'https:';
        return parsed.toString();
      }
    } catch {}
    return '';
  }

  function sanitizeTrackArtworkLite(raw?: string): string {
    const val = String(raw || '').trim();
    if (!val) return '';
    if (val.startsWith('data:image/') && val.length < 120_000) return val;
    return sanitizeHttpUrlLite(val);
  }

  function escapeHtmlAttrLite(value: string): string {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function parseCatalogProxyPath(rawProxyPath: string): { source: CatalogSourceId; remainder: string } | null {
    const trimmed = String(rawProxyPath || '').trim();
    const m = trimmed.match(/^\/api\/catalog\/proxy\/(truffled|gnmath|selenite|3kh0)(\/.*)$/i);
    if (m) {
      return { source: m[1].toLowerCase() as CatalogSourceId, remainder: m[2] };
    }
    const legacy = trimmed.match(/^\/api\/truffled\/proxy(\/.*)$/i);
    if (legacy) {
      return { source: 'truffled', remainder: legacy[1] };
    }
    return null;
  }

  function parseCatalogThumbPath(rawThumb: string): { source: CatalogSourceId; path: string } | null {
    try {
      const u = new URL(String(rawThumb || ''), 'http://local.invalid');
      if (u.pathname === '/api/catalog/thumb') {
        const s = (u.searchParams.get('s') || '').toLowerCase() as CatalogSourceId;
        const p = u.searchParams.get('p') || '';
        if (s in SOURCE_LABELS && p) return { source: s, path: p };
      } else if (u.pathname === '/api/truffled/thumb') {
        const p = u.searchParams.get('p') || '';
        if (p) return { source: 'truffled', path: p };
      }
    } catch {}
    return null;
  }

  function stripTrackersFromGameHtml(html: string): string {
    return html
      .replace(
        /<script\b[^>]*\bsrc\s*=\s*["'][^"']*(?:googletagmanager\.com|googlesyndication\.com|google-analytics\.com|doubleclick\.net|clarity\.ms|cloudflareinsights\.com)[^"']*["'][^>]*>\s*<\/script>/gi,
        ''
      )
      .replace(
        /<script\b[^>]*>[^<]*(?:gtag\(|dataLayer\s*=|adsbygoogle|clarity\()[\s\S]*?<\/script>/gi,
        ''
      );
  }

  function isStrictlyStandaloneHtml(rawHtml: string): boolean {
    if (!rawHtml || rawHtml.length < 1500) return false;
    // Strip harmless ad/analytics trackers first, then comments
    const h = stripTrackersFromGameHtml(rawHtml).replace(/<!--[\s\S]*?-->/g, '');

    // Reject redirect stubs / meta-refresh launchers
    if (/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(h)) return false;

    // Reject any <base href="http(s)://..."> or "//..." pointing at another site
    if (/<base\b[^>]*href\s*=\s*["']?(?:https?:|\/\/)/i.test(h)) return false;

    // Reject ANY external or relative <script src="..."> (only inline scripts or data:/blob: allowed)
    for (const m of h.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      const s = m[1].trim();
      if (s && !s.startsWith('data:') && !s.startsWith('blob:')) return false;
    }

    // Reject external/relative stylesheets, preloads, modulepreloads, manifests, imports
    for (const m of h.matchAll(/<link\b([^>]*)>/gi)) {
      const attrs = m[1];
      const rel = (attrs.match(/\brel\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
      const href = (attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
      if (!href || href.startsWith('data:') || href.startsWith('blob:') || href.startsWith('#')) continue;
      if (/stylesheet|preload|modulepreload|manifest|import/i.test(rel)) return false;
    }

    // Reject references to external game-asset CDNs
    if (
      /(?:cdn\.jsdelivr\.net|rawcdn\.githack\.com|raw\.githubusercontent\.com|unpkg\.com|cdnjs\.cloudflare\.com|cdn\.statically\.io|html-classic\.itch\.zone|itch\.io\/html|cdn\.glitch\.global)/i.test(
        h
      )
    ) {
      return false;
    }

    // Reject Unity/Godot/Construct/Ruffle/Emscripten multi-file runtime loaders
    if (
      /(?:createUnityInstance|UnityLoader|RufflePlayer|c2runtime\.js|c3runtime\.js|offlineClient\.js|shell-rom\.js|auto-rom\.js|EM_FS_|loadScript\s*\(|locateFile\s*[:(])/i.test(
        h
      )
    ) {
      return false;
    }

    // Reject dynamic script injection pointing at external/relative scripts
    if (/createElement\s*\(\s*["']script["']\s*\)/i.test(h) && /\.src\s*=/i.test(h)) {
      return false;
    }

    // Reject quoted binary/runtime asset paths
    if (
      /["'][a-zA-Z0-9_./-]+\.(?:wasm|unityweb|pck|swf|mjs|data\.gz|wasm\.br|js\.br|rom|iso|gcm)(?:[?#][^"']*)?["']/i.test(
        h
      )
    ) {
      return false;
    }

    // Reject tiny WebAssembly/Emscripten wrapper pages that pull assets via JS variables
    if (h.length < 15000 && /(?:Module\s*=|WebAssembly\.|fetch\s*\(|XMLHttpRequest)/i.test(h)) {
      return false;
    }

    // Reject relative/external media tags or CSS url() references (outside scripts)
    const noScripts = h.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    for (const m of noScripts.matchAll(
      /<(?:img|audio|video|source|iframe|embed|object)\b[^>]*(?:src|data)\s*=\s*["']([^"']+)["']/gi
    )) {
      const s = m[1].trim();
      if (s && !s.startsWith('data:') && !s.startsWith('blob:') && !s.startsWith('#')) return false;
    }
    for (const m of noScripts.matchAll(/url\(\s*["']?([^"') \t\r\n]+)["']?\s*\)/gi)) {
      const s = m[1].trim();
      if (s && !s.startsWith('data:') && !s.startsWith('blob:') && !s.startsWith('#')) return false;
    }

    return true;
  }

  const MAX_LITE_GAME_BYTES = 5 * 1024 * 1024;
  const STANDALONE_SCAN_TTL_MS = 6 * 60 * 60 * 1000;

  interface StandaloneScanState {
    scanning: boolean;
    proxyPaths: string[];
    scanned: number;
    total: number;
    completedAt: number;
    promise: Promise<void> | null;
  }

  const standaloneScanState: StandaloneScanState = {
    scanning: false,
    proxyPaths: [],
    scanned: 0,
    total: 0,
    completedAt: 0,
    promise: null,
  };

  function startStandaloneScanIfNeeded() {
    const fresh =
      standaloneScanState.completedAt > 0 &&
      Date.now() - standaloneScanState.completedAt < STANDALONE_SCAN_TTL_MS;
    if (fresh || standaloneScanState.scanning) return;

    standaloneScanState.scanning = true;
    standaloneScanState.scanned = 0;
    standaloneScanState.total = 0;
    standaloneScanState.proxyPaths = [];

    standaloneScanState.promise = (async () => {
      try {
        const [truffledRes, gnmathRes, seleniteRes, threekh0Res] = await Promise.allSettled([
          loadTruffledSource(false),
          loadGnMathSource(false),
          loadSeleniteSource(false),
          load3kh0Source(false),
        ]);
        const items: UnifiedCatalogItem[] = [
          ...(gnmathRes.status === 'fulfilled' ? gnmathRes.value.items : []),
          ...(seleniteRes.status === 'fulfilled' ? seleniteRes.value.items : []),
          ...(truffledRes.status === 'fulfilled' ? truffledRes.value.items : []),
          ...(threekh0Res.status === 'fulfilled' ? threekh0Res.value.items : []),
        ].filter((item) => Boolean(item.proxyPath));

        standaloneScanState.total = items.length;
        const found: string[] = [];
        let cursor = 0;
        const CONCURRENCY = 22;

        await Promise.all(
          Array.from({ length: CONCURRENCY }, async () => {
            while (cursor < items.length) {
              const item = items[cursor++];
              const parsed = parseCatalogProxyPath(String(item.proxyPath || ''));
              if (!parsed) {
                standaloneScanState.scanned++;
                continue;
              }
              const safeUrl = resolveSafeSourceUrl(parsed.source, parsed.remainder);
              if (!safeUrl) {
                standaloneScanState.scanned++;
                continue;
              }
              const ac = new AbortController();
              const timer = setTimeout(() => ac.abort(), 3800);
              try {
                const r = await fetch(safeUrl.toString(), {
                  signal: ac.signal,
                  redirect: 'manual',
                  headers: {
                    'User-Agent':
                      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                    Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
                  },
                });
                if (r.ok) {
                  const ct = guessMimeType(safeUrl.pathname, r.headers.get('content-type') || '');
                  if (ct.toLowerCase().includes('text/html')) {
                    const clHeader = Number(r.headers.get('content-length') || 0);
                    if (clHeader <= MAX_LITE_GAME_BYTES) {
                      const html = await r.text();
                      const byteLen = Buffer.byteLength(html, 'utf8');
                      if (
                        byteLen > 0 &&
                        byteLen <= MAX_LITE_GAME_BYTES &&
                        isStrictlyStandaloneHtml(html)
                      ) {
                        const normalized = String(item.proxyPath).trim().toLowerCase();
                        found.push(normalized);
                        standaloneScanState.proxyPaths = [...found];
                      }
                    }
                  }
                }
              } catch {
                // Skip unreachable/timed-out items
              } finally {
                clearTimeout(timer);
                standaloneScanState.scanned++;
              }
            }
          })
        );

        standaloneScanState.proxyPaths = found;
        standaloneScanState.completedAt = Date.now();
      } catch (err: any) {
        console.error('Standalone scan error:', err?.message || err);
      } finally {
        standaloneScanState.scanning = false;
        standaloneScanState.promise = null;
      }
    })();
  }

  app.get('/api/export-lite/standalone-games', (_req, res) => {
    startStandaloneScanIfNeeded();
    return res.json({
      proxyPaths: standaloneScanState.proxyPaths,
      scanning: standaloneScanState.scanning,
      scanned: standaloneScanState.scanned,
      total: standaloneScanState.total,
      completedAt: standaloneScanState.completedAt || null,
    });
  });

  function sanitizeHttpUrlLite(raw?: string): string {
    const val = String(raw || '').trim();
    if (!val) return '';
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {}
    return '';
  }

  async function fetchInlineThumbDataUri(game: ExportGameInput): Promise<string> {
    const rawThumb = String(game.thumbnail || '').trim();
    if (rawThumb.startsWith('data:image/') && rawThumb.length < 220_000) {
      return rawThumb;
    }

    const parsedThumb = parseCatalogThumbPath(rawThumb);
    if (parsedThumb) {
      const safeUrl = resolveSafeThumbUrl(parsedThumb.source, parsedThumb.path);
      if (safeUrl) {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 5000);
        try {
          const r = await fetch(safeUrl.toString(), {
            signal: ac.signal,
            redirect: 'manual',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8',
            },
          });
          if (r.ok) {
            const mime = guessMimeType(safeUrl.pathname, r.headers.get('content-type') || '');
            if (mime.startsWith('image/')) {
              const buf = Buffer.from(await r.arrayBuffer());
              if (buf.length > 0 && buf.length <= 450_000) {
                return `data:${mime};base64,${buf.toString('base64')}`;
              }
            }
          }
        } catch {
          // fall back below
        } finally {
          clearTimeout(timer);
        }
      }
    }

    return sanitizeHttpUrlLite(game.fallbackThumbnail) || sanitizeHttpUrlLite(rawThumb);
  }

  function buildAmethystLiteHtml(
    games: ExportedGameRecord[],
    tracks: ExportedTrackRecord[],
    faviconDataUri: string,
    options?: {
      customTitle?: string;
      customIcon?: string;
      customIconMime?: string;
      syncConfig?: { origin: string; projectId: string; dbId: string; apiKey: string } | null;
    }
  ): string {
    const escapeJsonForScript = (val: unknown) =>
      JSON.stringify(val)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');

    const safeGamesJson = escapeJsonForScript(games);
    const safeTracksJson = escapeJsonForScript(tracks);
    const safeSyncConfigJson = escapeJsonForScript(options?.syncConfig || null);
    const effectiveFavicon = options?.customIcon || faviconDataUri;
    const safeFavicon = escapeHtmlAttrLite(effectiveFavicon);
    const iconMime = escapeHtmlAttrLite(
      options?.customIconMime ||
        (effectiveFavicon.startsWith('data:image/svg+xml')
          ? 'image/svg+xml'
          : effectiveFavicon.endsWith('.png')
            ? 'image/png'
            : effectiveFavicon.endsWith('.ico')
              ? 'image/x-icon'
              : '')
    );
    const cleanTabTitle = String(options?.customTitle || 'Amethyst Lite').trim().slice(0, 60) || 'Amethyst Lite';
    const safeTabTitle = escapeHtmlAttrLite(cleanTabTitle);

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${safeTabTitle}</title>
  ${safeFavicon ? `<link rel="icon"${iconMime ? ` type="${iconMime}"` : ''} href="${safeFavicon}" />` : ''}
  <style>
    :root {
      --bg: #0b0912;
      --surface: #151024;
      --surface-2: #1d1532;
      --border: #31234f;
      --accent: #8b5cf6;
      --accent-soft: #c4b5fd;
      --text: #f8fafc;
      --muted: #94a3b8;
      --mini-h: 0px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      min-height: 100%;
      background:
        radial-gradient(900px 520px at 18% -10%, rgba(139, 92, 246, 0.24), transparent 62%),
        radial-gradient(760px 460px at 88% 4%, rgba(126, 34, 206, 0.2), transparent 60%),
        var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: max(14px, env(safe-area-inset-top)) 20px 14px;
      background: rgba(11, 9, 18, 0.88);
      backdrop-filter: blur(14px);
      border-bottom: 1px solid rgba(139, 92, 246, 0.24);
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      user-select: none;
    }
    .brand svg {
      width: 34px;
      height: 34px;
      filter: drop-shadow(0 4px 12px rgba(139, 92, 246, 0.45));
    }
    .brand-title {
      font-size: 24px;
      font-weight: 800;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: #fff;
    }
    .brand-tag {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--accent-soft);
      background: rgba(139, 92, 246, 0.16);
      border: 1px solid rgba(139, 92, 246, 0.36);
      padding: 3px 8px;
      border-radius: 999px;
    }
    .mode-tabs {
      display: none;
      align-items: center;
      gap: 6px;
      background: rgba(21, 16, 36, 0.92);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 4px;
    }
    .mode-tabs.show { display: inline-flex; }
    .mode-tab {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--muted);
      font-size: 12px;
      font-weight: 700;
      padding: 7px 14px;
      min-height: 34px;
      border-radius: 9px;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .mode-tab:hover { color: #fff; }
    .mode-tab.active {
      background: var(--accent);
      color: #fff;
      box-shadow: 0 4px 14px rgba(139, 92, 246, 0.35);
    }
    main {
      max-width: 1160px;
      margin: 0 auto;
      padding: 30px 20px calc(56px + var(--mini-h) + env(safe-area-inset-bottom));
    }
    .meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
      flex-wrap: wrap;
    }
    .meta-row h1 {
      font-size: 15px;
      font-weight: 700;
      color: var(--accent-soft);
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .meta-count {
      font-size: 12px;
      color: var(--muted);
    }
    .game-filter-tabs {
      display: none;
      align-items: center;
      gap: 6px;
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .game-filter-tabs.show { display: flex; }
    .filter-pill {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      font-size: 12px;
      font-weight: 700;
      padding: 6px 13px;
      min-height: 34px;
      border-radius: 10px;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .filter-pill:hover { color: #fff; border-color: rgba(139, 92, 246, 0.55); }
    .filter-pill.active {
      background: var(--accent);
      border-color: #c4b5fd;
      color: #fff;
    }
    .filter-pill.active-offline {
      background: rgba(16, 185, 129, 0.22);
      border-color: rgba(16, 185, 129, 0.6);
      color: #a7f3d0;
    }
    .section-note {
      font-size: 12px;
      color: var(--muted);
      margin-top: -10px;
      margin-bottom: 16px;
    }
    .search-box {
      position: relative;
      margin-bottom: 14px;
      max-width: 420px;
    }
    .search-box input {
      width: 100%;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 11px;
      color: var(--text);
      font-size: 13px;
      padding: 9px 34px 9px 13px;
      outline: none;
      transition: border-color 0.15s ease;
    }
    .search-box input:focus {
      border-color: var(--accent);
    }
    .search-box input::placeholder {
      color: var(--muted);
    }
    .search-clear {
      display: none;
      position: absolute;
      right: 8px;
      top: 50%;
      transform: translateY(-50%);
      border: 0;
      background: transparent;
      color: var(--muted);
      font-size: 16px;
      line-height: 1;
      padding: 4px 6px;
      cursor: pointer;
    }
    .search-clear.show { display: block; }
    .search-clear:hover { color: #fff; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 18px;
    }
    .card {
      display: flex;
      flex-direction: column;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      overflow: hidden;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
      text-align: left;
      color: inherit;
    }
    .card:hover {
      transform: translateY(-3px);
      border-color: var(--accent);
      box-shadow: 0 14px 30px rgba(88, 28, 135, 0.32);
    }
    .thumb {
      position: relative;
      aspect-ratio: 16 / 10;
      width: 100%;
      background: linear-gradient(135deg, #1b1231, #0f0b1c);
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .thumb-fallback {
      width: 44px;
      height: 44px;
      opacity: 0.72;
    }
    .card-body {
      padding: 13px 14px 14px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex: 1;
    }
    .card-title {
      font-size: 15px;
      font-weight: 700;
      color: #fff;
      line-height: 1.3;
    }
    .card-sub {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: auto;
      font-size: 11px;
      color: var(--muted);
    }
    .badge {
      font-size: 10px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }
    .badge-offline {
      background: rgba(16, 185, 129, 0.16);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #6ee7b7;
    }
    .badge-web {
      background: rgba(139, 92, 246, 0.16);
      border: 1px solid rgba(139, 92, 246, 0.4);
      color: #ddd6fe;
    }
    .badge-preview {
      background: rgba(245, 158, 11, 0.16);
      border: 1px solid rgba(245, 158, 11, 0.4);
      color: #fcd34d;
    }
    .track-list {
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .track-row {
      display: flex;
      align-items: center;
      gap: 12px;
      width: 100%;
      padding: 10px 12px;
      border-radius: 14px;
      background: var(--surface);
      border: 1px solid var(--border);
      color: inherit;
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
    }
    .track-row:hover {
      background: var(--surface-2);
      border-color: rgba(139, 92, 246, 0.65);
    }
    .track-row.active {
      background: rgba(139, 92, 246, 0.18);
      border-color: var(--accent);
      box-shadow: 0 8px 24px rgba(88, 28, 135, 0.28);
    }
    .track-art {
      position: relative;
      width: 48px;
      height: 48px;
      border-radius: 10px;
      overflow: hidden;
      background: linear-gradient(135deg, #241842, #100b1e);
      border: 1px solid rgba(139, 92, 246, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .track-art img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .track-info {
      flex: 1;
      min-width: 0;
    }
    .track-title {
      font-size: 14px;
      font-weight: 700;
      color: #fff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .track-artist {
      font-size: 12px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }
    .track-right {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }
    .track-dur {
      font-size: 12px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      min-width: 34px;
      text-align: right;
    }
    .track-play-pill {
      width: 32px;
      height: 32px;
      border-radius: 999px;
      background: rgba(139, 92, 246, 0.2);
      border: 1px solid rgba(139, 92, 246, 0.45);
      color: #ede9fe;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
    }
    .track-row.active .track-play-pill {
      background: var(--accent);
      border-color: #c4b5fd;
      color: #fff;
    }
    .empty {
      text-align: center;
      color: var(--muted);
      padding: 60px 20px;
      font-size: 14px;
    }
    .player {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: var(--mini-h);
      z-index: 50;
      display: none;
      flex-direction: column;
      background: #07050c;
    }
    .player.open { display: flex; }
    .player-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: max(10px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) 10px max(14px, env(safe-area-inset-left));
      background: rgba(18, 12, 30, 0.96);
      border-bottom: 1px solid var(--border);
    }
    .player-title {
      font-size: 14px;
      font-weight: 700;
      color: #fff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .player-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: #f1f5f9;
      font-size: 12px;
      font-weight: 700;
      padding: 8px 13px;
      min-height: 36px;
      border-radius: 9px;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .btn:hover { background: #2c204a; border-color: var(--accent); }
    .btn-primary {
      background: var(--accent);
      border-color: #a78bfa;
      color: #fff;
    }
    .btn-primary:hover { background: #7c3aed; }
    .frame-wrap {
      flex: 1;
      position: relative;
      background: #000;
    }
    .frame-wrap iframe {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
      background: #000;
    }
    /* Persistent Bottom Music Mini Player */
    .mini-player {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 60;
      display: none;
      background: rgba(15, 11, 26, 0.96);
      backdrop-filter: blur(18px);
      border-top: 1px solid rgba(139, 92, 246, 0.36);
      padding: 10px max(16px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
      box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.5);
    }
    .mini-player.show { display: block; }
    .mini-inner {
      max-width: 1160px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.5fr) auto;
      align-items: center;
      gap: 14px;
    }
    .mini-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .mini-art {
      width: 44px;
      height: 44px;
      border-radius: 9px;
      overflow: hidden;
      background: #1d1532;
      border: 1px solid rgba(139, 92, 246, 0.3);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .mini-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .mini-text { min-width: 0; }
    .mini-title {
      font-size: 13px;
      font-weight: 700;
      color: #fff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .mini-sub {
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 1px;
    }
    .mini-center {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }
    .mini-controls {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
    }
    .icon-btn {
      appearance: none;
      width: 36px;
      height: 36px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: #f8fafc;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      font-size: 12px;
      font-weight: 700;
      transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
    }
    .icon-btn:hover { background: #2c204a; border-color: var(--accent); }
    .icon-btn.play-main {
      width: 40px;
      height: 40px;
      background: var(--accent);
      border-color: #c4b5fd;
      color: #fff;
      font-size: 13px;
    }
    .icon-btn.play-main:hover { background: #7c3aed; }
    .seek-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .time-lbl {
      font-size: 10px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      min-width: 30px;
    }
    .time-lbl.end { text-align: right; }
    .range {
      -webkit-appearance: none;
      appearance: none;
      flex: 1;
      height: 5px;
      border-radius: 999px;
      background: #2c204a;
      outline: none;
      cursor: pointer;
      accent-color: var(--accent);
    }
    .range::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #c4b5fd;
      border: 2px solid var(--accent);
      cursor: pointer;
    }
    .mini-vol {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 126px;
    }
    .hidden-host {
      position: fixed;
      bottom: 0;
      right: 0;
      width: 1px;
      height: 1px;
      opacity: 0.001;
      pointer-events: none;
      overflow: hidden;
      z-index: 0;
    }
    @media (max-width: 640px) {
      header {
        padding: max(12px, env(safe-area-inset-top)) 14px 12px;
        gap: 9px;
      }
      .brand { gap: 9px; }
      .brand svg { width: 28px; height: 28px; }
      .brand-title { font-size: 19px; letter-spacing: 0.15em; }
      .brand-tag { font-size: 10px; padding: 2px 7px; }
      main {
        padding: 18px 12px calc(32px + var(--mini-h) + env(safe-area-inset-bottom));
      }
      .meta-row { margin-bottom: 14px; }
      .meta-row h1 { font-size: 13px; }
      .grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 11px;
      }
      .card { border-radius: 13px; }
      .card-body { padding: 10px 10px 11px; gap: 5px; }
      .card-title { font-size: 13px; }
      .card-sub { font-size: 10px; gap: 4px; flex-wrap: wrap; }
      .badge { font-size: 9px; padding: 2px 6px; }
      .track-row { padding: 9px 10px; gap: 10px; }
      .track-art { width: 42px; height: 42px; }
      .track-title { font-size: 13px; }
      .track-artist { font-size: 11px; }
      .track-right .badge { display: none; }
      .player-title { font-size: 13px; }
      .btn { padding: 8px 11px; min-height: 38px; font-size: 12px; }
      .mini-player {
        padding: 9px 12px max(9px, env(safe-area-inset-bottom));
      }
      .mini-inner {
        grid-template-columns: 1fr auto;
        grid-template-areas:
          "meta controls"
          "seek seek";
        gap: 7px 10px;
      }
      .mini-meta { grid-area: meta; }
      .mini-center { display: contents; }
      .mini-controls { grid-area: controls; gap: 7px; }
      .seek-row { grid-area: seek; }
      .mini-vol { display: none; }
      .mini-art { width: 38px; height: 38px; }
      .icon-btn { width: 34px; height: 34px; }
      .icon-btn.play-main { width: 38px; height: 38px; }
      /* Collapse to 1 slim row when a game is open on phone */
      body.game-open .seek-row { display: none; }
      body.game-open .mini-inner {
        grid-template-areas: "meta controls";
        gap: 8px;
      }
    }
    /* Sync-aware account button & sign-in modal */
    .account-btn {
      display: none;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      border-radius: 999px;
      border: 1px solid rgba(139, 92, 246, 0.5);
      background: rgba(139, 92, 246, 0.16);
      color: #ede9fe;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .account-btn.visible { display: inline-flex; }
    .account-btn:hover { background: rgba(139, 92, 246, 0.3); }
    .account-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #34d399;
      flex-shrink: 0;
    }
    .sync-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 80;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(6, 4, 12, 0.82);
      backdrop-filter: blur(8px);
    }
    .sync-modal-backdrop.open { display: flex; }
    .sync-modal {
      width: 100%;
      max-width: 390px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.7);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .sync-modal h2 { font-size: 16px; font-weight: 800; color: #fff; }
    .sync-modal p { font-size: 12px; color: var(--muted); line-height: 1.45; }
    .sync-field {
      width: 100%;
      background: #0d0917;
      border: 1px solid var(--border);
      border-radius: 10px;
      color: #fff;
      font-size: 13px;
      padding: 9px 12px;
      outline: none;
    }
    .sync-field:focus { border-color: var(--accent); }
    .sync-error { font-size: 12px; color: #fca5a5; min-height: 16px; }
    .sync-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
    .save-drawer {
      display: none;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      background: #140e24;
      border-bottom: 1px solid rgba(52, 211, 153, 0.35);
    }
    .save-drawer.open { display: flex; }
    .save-drawer input {
      background: #0d0917;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: #fff;
      font-size: 12px;
      padding: 6px 10px;
      outline: none;
      min-width: 140px;
      flex: 1;
    }
    .save-drawer input:focus { border-color: #34d399; }
    .save-status { font-size: 11px; color: #6ee7b7; width: 100%; }
    .card-progress {
      font-size: 10px;
      color: #6ee7b7;
      margin-top: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="amethystTop" x1="6" y1="4" x2="30" y2="22" gradientUnits="userSpaceOnUse">
            <stop stop-color="#ddd6fe" />
            <stop offset="0.55" stop-color="#a78bfa" />
            <stop offset="1" stop-color="#7c3aed" />
          </linearGradient>
          <linearGradient id="amethystDeep" x1="18" y1="12" x2="18" y2="34" gradientUnits="userSpaceOnUse">
            <stop stop-color="#8b5cf6" />
            <stop offset="1" stop-color="#4c1d95" />
          </linearGradient>
        </defs>
        <path d="M18 2L31 11L26.5 29L18 34L9.5 29L5 11L18 2Z" fill="url(#amethystDeep)" />
        <path d="M18 2L31 11L18 17.5L5 11L18 2Z" fill="url(#amethystTop)" />
        <path d="M18 2L24 14.5L18 17.5L12 14.5L18 2Z" fill="#ede9fe" fill-opacity="0.45" />
        <path d="M5 11L18 17.5L9.5 29L5 11Z" fill="#a78bfa" fill-opacity="0.28" />
        <path d="M31 11L26.5 29L18 17.5L31 11Z" fill="#3b0764" fill-opacity="0.38" />
        <path d="M18 17.5L26.5 29L18 34L9.5 29L18 17.5Z" fill="#6d28d9" fill-opacity="0.55" />
      </svg>
      <span class="brand-title">Amethyst</span>
      <span class="brand-tag">Lite</span>
    </div>
    <nav class="mode-tabs" id="modeTabs" aria-label="Library sections">
      <button type="button" class="mode-tab" id="tabGamesBtn">Games</button>
      <button type="button" class="mode-tab" id="tabMusicBtn">Music</button>
    </nav>
    <button type="button" class="account-btn" id="liteAccountBtn" aria-label="Account sync">
      <span id="liteAccountDot" class="account-dot" style="display:none;"></span>
      <span id="liteAccountLabel">Sign In</span>
    </button>
  </header>

  <main>
    <section id="gamesSection">
      <div class="meta-row">
        <h1>Included Games</h1>
        <span class="meta-count" id="gameCount"></span>
      </div>
      <div class="game-filter-tabs" id="gameFilterTabs" aria-label="Filter games">
        <button type="button" class="filter-pill active" id="filterAllBtn">All Games</button>
        <button type="button" class="filter-pill" id="filterOfflineBtn">Offline Games</button>
      </div>
      <div class="search-box" id="gameSearchWrap">
        <input type="text" id="gameSearchInput" placeholder="Search games..." aria-label="Search games" />
        <button type="button" class="search-clear" id="gameSearchClear" aria-label="Clear game search">&times;</button>
      </div>
      <div class="grid" id="gameGrid"></div>
      <div class="empty" id="emptyState" style="display:none;">No games included in this file.</div>
    </section>

    <section id="musicSection" style="display:none;">
      <div class="meta-row">
        <h1>Included Music</h1>
        <span class="meta-count" id="trackCount"></span>
      </div>
      <p class="section-note">Songs stream over the internet and keep playing while you open a game.</p>
      <div class="search-box" id="musicSearchWrap">
        <input type="text" id="musicSearchInput" placeholder="Search songs or artists..." aria-label="Search songs" />
        <button type="button" class="search-clear" id="musicSearchClear" aria-label="Clear song search">&times;</button>
      </div>
      <div class="track-list" id="trackList"></div>
      <div class="empty" id="emptyMusic" style="display:none;">No music tracks included in this file.</div>
    </section>
  </main>

  <div class="player" id="playerOverlay" aria-hidden="true">
    <div class="player-bar">
      <div class="player-title" id="playerTitle"></div>
      <div class="player-actions">
        <button type="button" class="btn" id="liteSaveBtn" style="display:none;">Save Progress</button>
        <button type="button" class="btn" id="fullscreenBtn">Fullscreen</button>
        <button type="button" class="btn btn-primary" id="backBtn">Back to Games</button>
      </div>
    </div>
    <div class="save-drawer" id="liteSaveDrawer">
      <input type="text" id="liteSaveLabel" maxlength="80" placeholder="Checkpoint (e.g. Level 5)" />
      <input type="text" id="liteSaveNote" maxlength="1000" placeholder="Optional note or save code..." />
      <button type="button" class="btn btn-primary" id="liteSaveSubmit">Save</button>
      <span class="save-status" id="liteSaveStatus"></span>
    </div>
    <div class="frame-wrap" id="frameWrap">
      <iframe
        id="gameFrame"
        allow="autoplay; fullscreen; gamepad; clipboard-read; clipboard-write"
        allowfullscreen
        sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-downloads allow-popups"
      ></iframe>
    </div>
  </div>

  <!-- Sync-only Sign In Modal (shown ONLY when normal Amethyst site is reachable) -->
  <div class="sync-modal-backdrop" id="liteSignInModal" role="dialog" aria-modal="true" aria-labelledby="liteSyncTitle">
    <div class="sync-modal">
      <h2 id="liteSyncTitle">Sync with Amethyst</h2>
      <p id="liteSyncDesc">The main Amethyst site is reachable. Sign in with your account to sync favorites, play counts, and saved game progress — or continue offline.</p>
      <div id="liteSignedOutPane" style="display:flex;flex-direction:column;gap:8px;">
        <input type="text" id="liteAuthUser" class="sync-field" placeholder="Amethyst username" autocomplete="username" />
        <input type="password" id="liteAuthPass" class="sync-field" placeholder="Password" autocomplete="current-password" />
        <div class="sync-error" id="liteAuthError"></div>
        <div class="sync-actions">
          <button type="button" class="btn" id="liteSkipSyncBtn">Continue Offline</button>
          <button type="button" class="btn btn-primary" id="liteLoginBtn">Sign In &amp; Sync</button>
        </div>
      </div>
      <div id="liteSignedInPane" style="display:none;flex-direction:column;gap:10px;">
        <p id="liteSignedInText" style="color:#d8b4fe;font-weight:700;"></p>
        <div class="sync-actions">
          <button type="button" class="btn" id="liteCloseModalBtn">Close</button>
          <button type="button" class="btn" id="liteRefreshSyncBtn">Sync Now</button>
          <button type="button" class="btn btn-primary" id="liteLogoutBtn">Sign Out</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Persistent Mini Music Player -->
  <div class="mini-player" id="miniPlayer" aria-label="Music Player">
    <div class="mini-inner">
      <div class="mini-meta">
        <div class="mini-art" id="miniArt"></div>
        <div class="mini-text">
          <div class="mini-title" id="miniTitle">Select a song</div>
          <div class="mini-sub" id="miniSub">Ready to play</div>
        </div>
      </div>
      <div class="mini-center">
        <div class="mini-controls">
          <button type="button" class="icon-btn" id="prevTrackBtn" aria-label="Previous track">&#9664;&#9664;</button>
          <button type="button" class="icon-btn play-main" id="playPauseBtn" aria-label="Play or pause">&#9654;</button>
          <button type="button" class="icon-btn" id="nextTrackBtn" aria-label="Next track">&#9654;&#9654;</button>
        </div>
        <div class="seek-row">
          <span class="time-lbl" id="curTime">0:00</span>
          <input type="range" class="range" id="seekBar" min="0" max="100" value="0" step="0.5" aria-label="Seek track" />
          <span class="time-lbl end" id="durTime">0:00</span>
        </div>
      </div>
      <div class="mini-vol">
        <button type="button" class="icon-btn" id="muteBtn" aria-label="Toggle mute">VOL</button>
        <input type="range" class="range" id="volBar" min="0" max="1" value="0.85" step="0.02" aria-label="Volume" />
      </div>
    </div>
  </div>

  <div class="hidden-host" aria-hidden="true">
    <audio id="liteAudio" preload="metadata"></audio>
    <div id="liteYtHost"></div>
    <iframe id="liteScFrame" allow="autoplay" width="100" height="100" style="border:0;"></iframe>
  </div>

  <script>
    const GAMES = ${safeGamesJson};
    const TRACKS = ${safeTracksJson};
    const SYNC_CONFIG = ${safeSyncConfigJson};

    const modeTabs = document.getElementById('modeTabs');
    const tabGamesBtn = document.getElementById('tabGamesBtn');
    const tabMusicBtn = document.getElementById('tabMusicBtn');
    const gamesSection = document.getElementById('gamesSection');
    const musicSection = document.getElementById('musicSection');

    const grid = document.getElementById('gameGrid');
    const emptyState = document.getElementById('emptyState');
    const gameCount = document.getElementById('gameCount');
    const overlay = document.getElementById('playerOverlay');
    const frame = document.getElementById('gameFrame');
    const frameWrap = document.getElementById('frameWrap');
    const playerTitle = document.getElementById('playerTitle');
    const backBtn = document.getElementById('backBtn');
    const fullscreenBtn = document.getElementById('fullscreenBtn');

    const trackList = document.getElementById('trackList');
    const trackCount = document.getElementById('trackCount');
    const emptyMusic = document.getElementById('emptyMusic');
    const miniPlayer = document.getElementById('miniPlayer');
    const miniArt = document.getElementById('miniArt');
    const miniTitle = document.getElementById('miniTitle');
    const miniSub = document.getElementById('miniSub');
    const prevTrackBtn = document.getElementById('prevTrackBtn');
    const playPauseBtn = document.getElementById('playPauseBtn');
    const nextTrackBtn = document.getElementById('nextTrackBtn');
    const seekBar = document.getElementById('seekBar');
    const curTime = document.getElementById('curTime');
    const durTime = document.getElementById('durTime');
    const muteBtn = document.getElementById('muteBtn');
    const volBar = document.getElementById('volBar');

    const audioEl = document.getElementById('liteAudio');
    const scFrame = document.getElementById('liteScFrame');

    const SHARD_SVG = '<svg width="24" height="24" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M18 2L31 11L26.5 29L18 34L9.5 29L5 11L18 2Z" fill="#7c3aed" fill-opacity="0.75"/><path d="M18 2L31 11L18 17.5L5 11L18 2Z" fill="#c4b5fd" fill-opacity="0.8"/></svg>';

    function formatTime(sec) {
      if (!Number.isFinite(sec) || sec <= 0) return '0:00';
      const s = Math.floor(sec);
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }

    function decodeBase64Utf8(b64) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    }

    function syncMiniHeight() {
      if (miniPlayer.classList.contains('show')) {
        const h = Math.ceil(miniPlayer.getBoundingClientRect().height || 0);
        document.documentElement.style.setProperty('--mini-h', h + 'px');
      } else {
        document.documentElement.style.setProperty('--mini-h', '0px');
      }
    }
    window.addEventListener('resize', syncMiniHeight);

    function setActiveTab(tab) {
      const showGames = tab === 'games';
      gamesSection.style.display = showGames ? 'block' : 'none';
      musicSection.style.display = showGames ? 'none' : 'block';
      tabGamesBtn.classList.toggle('active', showGames);
      tabMusicBtn.classList.toggle('active', !showGames);
    }

    if (GAMES.length > 0 && TRACKS.length > 0) {
      modeTabs.classList.add('show');
      tabGamesBtn.textContent = 'Games (' + GAMES.length + ')';
      tabMusicBtn.textContent = 'Music (' + TRACKS.length + ')';
      tabGamesBtn.addEventListener('click', function () { setActiveTab('games'); });
      tabMusicBtn.addEventListener('click', function () { setActiveTab('music'); });
      setActiveTab('games');
    } else if (TRACKS.length > 0) {
      setActiveTab('music');
    } else {
      setActiveTab('games');
    }

    // ---------- GAMES ----------
    const gameFilterTabs = document.getElementById('gameFilterTabs');
    const filterAllBtn = document.getElementById('filterAllBtn');
    const filterOfflineBtn = document.getElementById('filterOfflineBtn');
    const gameSearchWrap = document.getElementById('gameSearchWrap');
    const gameSearchInput = document.getElementById('gameSearchInput');
    const gameSearchClear = document.getElementById('gameSearchClear');
    let gameFilter = 'all';
    let gameQuery = '';

    if (GAMES.length < 3 && gameSearchWrap) {
      gameSearchWrap.style.display = 'none';
    }
    if (gameSearchInput && gameSearchClear) {
      gameSearchInput.addEventListener('input', function () {
        gameQuery = (gameSearchInput.value || '').trim().toLowerCase();
        gameSearchClear.classList.toggle('show', gameQuery.length > 0);
        renderGames();
      });
      gameSearchClear.addEventListener('click', function () {
        gameSearchInput.value = '';
        gameQuery = '';
        gameSearchClear.classList.remove('show');
        renderGames();
      });
    }

    let currentOpenGame = null;

    function openGame(game) {
      currentOpenGame = game;
      playerTitle.textContent = game.title || 'Game';
      if (liteSaveDrawer) liteSaveDrawer.classList.remove('open');
      if (liteSaveStatus) liteSaveStatus.textContent = '';
      if (liteSaveBtn) {
        liteSaveBtn.style.display = (syncAvailable && syncUser) ? 'inline-flex' : 'none';
      }
      if (typeof loadProgressIntoDrawer === 'function') {
        loadProgressIntoDrawer(game);
      }
      if (syncAvailable && syncUser && typeof recordLiteGamePlay === 'function') {
        recordLiteGamePlay(game);
      }
      if (game.embeddedHtmlBase64) {
        const html = decodeBase64Utf8(game.embeddedHtmlBase64);
        frame.removeAttribute('src');
        frame.srcdoc = html;
      } else if (game.launchUrl) {
        frame.removeAttribute('srcdoc');
        frame.src = game.launchUrl;
      } else {
        return;
      }
      document.body.classList.add('game-open');
      overlay.classList.add('open');
      overlay.setAttribute('aria-hidden', 'false');
      syncMiniHeight();
    }

    function closeGame() {
      currentOpenGame = null;
      overlay.classList.remove('open');
      overlay.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('game-open');
      if (liteSaveDrawer) liteSaveDrawer.classList.remove('open');
      frame.removeAttribute('srcdoc');
      frame.removeAttribute('src');
      syncMiniHeight();
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(function () {});
      }
    }

    backBtn.addEventListener('click', closeGame);
    fullscreenBtn.addEventListener('click', function () {
      const el = frameWrap || frame;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(function () {});
      } else if (el.requestFullscreen) {
        el.requestFullscreen().catch(function () {});
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay.classList.contains('open')) {
        closeGame();
      }
    });

    const offlineGamesList = GAMES.filter(function (g) { return g.mode === 'embedded'; });
    const onlineGamesCount = GAMES.length - offlineGamesList.length;

    if (offlineGamesList.length > 0 && onlineGamesCount > 0) {
      gameFilterTabs.classList.add('show');
      filterAllBtn.textContent = 'All Games (' + GAMES.length + ')';
      filterOfflineBtn.textContent = 'Offline Games (' + offlineGamesList.length + ')';
      filterAllBtn.addEventListener('click', function () {
        gameFilter = 'all';
        renderGames();
      });
      filterOfflineBtn.addEventListener('click', function () {
        gameFilter = 'offline';
        renderGames();
      });
    }

    function renderGames() {
      const baseList = gameFilter === 'offline' ? offlineGamesList : GAMES;
      const list = gameQuery
        ? baseList.filter(function (g) {
            return (
              String(g.title || '').toLowerCase().indexOf(gameQuery) !== -1 ||
              String(g.genre || '').toLowerCase().indexOf(gameQuery) !== -1 ||
              String(g.sourceName || '').toLowerCase().indexOf(gameQuery) !== -1
            );
          })
        : baseList;
      filterAllBtn.className = 'filter-pill' + (gameFilter === 'all' ? ' active' : '');
      filterOfflineBtn.className = 'filter-pill' + (gameFilter === 'offline' ? ' active-offline' : '');

      gameCount.textContent = list.length + (list.length === 1 ? ' game' : ' games') +
        (gameFilter === 'offline'
          ? ' · 100% offline-ready'
          : (offlineGamesList.length > 0 ? ' · ' + offlineGamesList.length + ' offline-ready' : ' · requires internet'));

      grid.innerHTML = '';
      if (!list.length) {
        emptyState.style.display = 'block';
        emptyState.textContent = gameQuery
          ? 'No games match your search.'
          : gameFilter === 'offline'
            ? 'No fully offline games included in this file.'
            : 'No games included in this file.';
        return;
      }
      emptyState.style.display = 'none';

      list.forEach(function (game) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'card';

        const thumb = document.createElement('div');
        thumb.className = 'thumb';
        if (game.thumbnailData) {
          const img = document.createElement('img');
          img.src = game.thumbnailData;
          img.alt = game.title || '';
          img.onerror = function () { img.style.display = 'none'; };
          thumb.appendChild(img);
        } else {
          thumb.innerHTML = SHARD_SVG;
        }

        const body = document.createElement('div');
        body.className = 'card-body';

        const title = document.createElement('div');
        title.className = 'card-title';
        title.textContent = game.title || 'Untitled Game';

        const sub = document.createElement('div');
        sub.className = 'card-sub';
        const genre = document.createElement('span');
        genre.textContent = game.genre || game.sourceName || 'Game';

        const isOffline = game.mode === 'embedded';
        const badge = document.createElement('span');
        badge.className = 'badge ' + (isOffline ? 'badge-offline' : 'badge-web');
        badge.textContent = isOffline ? 'Offline' : 'Online';

        sub.appendChild(genre);
        sub.appendChild(badge);
        body.appendChild(title);
        body.appendChild(sub);
        if (syncUser && progressByGameId[game.id]) {
          const prog = progressByGameId[game.id];
          const progLine = document.createElement('div');
          progLine.className = 'card-progress';
          const bits = [];
          if (prog.progressLabel) bits.push(prog.progressLabel);
          if (prog.playedCount > 0) bits.push('Played ' + prog.playedCount + 'x');
          if (favoriteGameIds[game.id]) bits.push('★');
          progLine.textContent = bits.join(' · ') || 'Saved';
          body.appendChild(progLine);
        } else if (syncUser && favoriteGameIds[game.id]) {
          const favLine = document.createElement('div');
          favLine.className = 'card-progress';
          favLine.textContent = '★ Favorite';
          body.appendChild(favLine);
        }
        btn.appendChild(thumb);
        btn.appendChild(body);
        btn.addEventListener('click', function () { openGame(game); });
        grid.appendChild(btn);
      });
    }

    renderGames();

    // ---------- MUSIC ENGINE ----------
    let activeIdx = -1;
    let isPlaying = false;
    let volume = 0.85;
    let isMuted = false;
    let curSec = 0;
    let durSec = 0;
    let isSeeking = false;
    let switchSuppressUntil = 0;

    let ytReady = false;
    let ytLoading = null;
    let ytPlayer = null;
    let ytPoll = null;
    let ytRetryTimer = null;

    let scLoading = null;
    let scWidget = null;
    let scInitialized = false;
    let scPendingTrack = null;

    const trackRows = [];

    function renderMiniArtwork(src) {
      miniArt.innerHTML = '';
      if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.onerror = function () { miniArt.innerHTML = SHARD_SVG; };
        miniArt.appendChild(img);
      } else {
        miniArt.innerHTML = SHARD_SVG;
      }
    }

    function updateUiState() {
      playPauseBtn.textContent = isPlaying ? '❚❚' : '▶';
      muteBtn.textContent = isMuted || volume === 0 ? 'OFF' : 'VOL';
      trackRows.forEach(function (entry, idx) {
        const active = idx === activeIdx;
        entry.row.classList.toggle('active', active);
        entry.pill.textContent = active && isPlaying ? '❚❚' : '▶';
      });
    }

    function updateProgress(c, d) {
      curSec = Number.isFinite(c) && c > 0 ? c : 0;
      if (Number.isFinite(d) && d > 0) durSec = d;
      curTime.textContent = formatTime(curSec);
      durTime.textContent = formatTime(durSec);
      if (!isSeeking && durSec > 0) {
        seekBar.max = String(durSec);
        seekBar.value = String(Math.min(curSec, durSec));
      }
    }

    function stopAllEngines() {
      if (ytPoll) { clearInterval(ytPoll); ytPoll = null; }
      if (ytRetryTimer) { clearTimeout(ytRetryTimer); ytRetryTimer = null; }
      try { audioEl.pause(); } catch {}
      try { if (ytPlayer && ytPlayer.pauseVideo) ytPlayer.pauseVideo(); } catch {}
      try { if (scWidget && scWidget.pause) scWidget.pause(); } catch {}
    }

    function getEffectiveVolume() {
      return isMuted ? 0 : Math.max(0, Math.min(1, volume));
    }

    function applyVolume() {
      const eff = getEffectiveVolume();
      try {
        audioEl.muted = isMuted;
        audioEl.volume = volume;
      } catch {}
      try {
        if (ytPlayer && ytPlayer.setVolume) {
          if (eff === 0) ytPlayer.mute();
          else {
            ytPlayer.unMute();
            ytPlayer.setVolume(Math.round(eff * 100));
          }
        }
      } catch {}
      try {
        if (scWidget && scWidget.setVolume) {
          scWidget.setVolume(Math.round(eff * 100));
        }
      } catch {}
    }

    function ensureYouTubeApi() {
      if (ytReady && window.YT && window.YT.Player) return Promise.resolve();
      if (ytLoading) return ytLoading;
      ytLoading = new Promise(function (resolve, reject) {
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = function () {
          ytReady = true;
          if (typeof prev === 'function') prev();
          resolve();
        };
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.async = true;
        s.onerror = function () {
          ytLoading = null;
          reject(new Error('YouTube API blocked or offline'));
        };
        document.head.appendChild(s);
        setTimeout(function () {
          if (!ytReady) {
            ytLoading = null;
            reject(new Error('YouTube API timeout'));
          }
        }, 12000);
      });
      return ytLoading;
    }

    function startYtPoll() {
      if (ytPoll) clearInterval(ytPoll);
      ytPoll = setInterval(function () {
        if (!ytPlayer || !ytPlayer.getCurrentTime) return;
        const t = TRACKS[activeIdx];
        if (!t || t.playbackType !== 'youtube') return;
        try {
          updateProgress(ytPlayer.getCurrentTime(), ytPlayer.getDuration() || t.durationSec || 0);
        } catch {}
      }, 500);
    }

    function scheduleYtNudge(trackIdx) {
      if (ytRetryTimer) clearTimeout(ytRetryTimer);
      ytRetryTimer = setTimeout(function () {
        if (activeIdx !== trackIdx || !isPlaying || !ytPlayer || !ytPlayer.getPlayerState) return;
        try {
          const st = ytPlayer.getPlayerState();
          // UNSTARTED (-1), CUED (5), or transient PAUSED (2)
          if (st === -1 || st === 5 || st === 2) {
            ytPlayer.playVideo();
          }
        } catch {}
      }, 900);
    }

    function playYouTube(track, idx) {
      ensureYouTubeApi().then(function () {
        if (activeIdx !== idx) return;
        const playerVars = {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          rel: 0,
          playsinline: 1,
        };
        if (window.location.origin && window.location.origin !== 'null' && /^https?:/.test(window.location.origin)) {
          playerVars.origin = window.location.origin;
        }
        if (!ytPlayer) {
          ytPlayer = new window.YT.Player('liteYtHost', {
            height: '1',
            width: '1',
            videoId: track.playbackId,
            playerVars: playerVars,
            events: {
              onReady: function (e) {
                if (activeIdx !== idx) return;
                applyVolume();
                try {
                  e.target.loadVideoById(track.playbackId);
                  e.target.playVideo();
                } catch {}
                startYtPoll();
                scheduleYtNudge(idx);
              },
              onStateChange: function (e) {
                const cur = TRACKS[activeIdx];
                if (!cur || cur.playbackType !== 'youtube') return;
                if (e.data === 1) {
                  isPlaying = true;
                  miniSub.textContent = cur.artist + (cur.isPreview ? ' · Preview' : '');
                  updateUiState();
                  startYtPoll();
                } else if (e.data === 2) {
                  if (Date.now() < switchSuppressUntil) {
                    scheduleYtNudge(activeIdx);
                    return;
                  }
                  isPlaying = false;
                  updateUiState();
                } else if (e.data === 5 || e.data === -1) {
                  if (isPlaying) scheduleYtNudge(activeIdx);
                } else if (e.data === 0) {
                  playNext();
                }
              },
              onError: function () {
                if (activeIdx !== idx) return;
                miniSub.textContent = 'Stream unavailable — skipping';
                setTimeout(function () {
                  if (activeIdx === idx && TRACKS.length > 1) playNext();
                }, 1200);
              }
            }
          });
        } else {
          applyVolume();
          try {
            ytPlayer.loadVideoById(track.playbackId);
            ytPlayer.playVideo();
          } catch {}
          startYtPoll();
          scheduleYtNudge(idx);
        }
      }).catch(function () {
        if (activeIdx === idx) {
          isPlaying = false;
          miniSub.textContent = 'Needs internet to stream YouTube';
          updateUiState();
        }
      });
    }

    function ensureSoundCloudApi() {
      if (window.SC && window.SC.Widget) return Promise.resolve();
      if (scLoading) return scLoading;
      scLoading = new Promise(function (resolve, reject) {
        const s = document.createElement('script');
        s.src = 'https://w.soundcloud.com/player/api.js';
        s.async = true;
        s.onload = function () { resolve(); };
        s.onerror = function () { scLoading = null; reject(new Error('SoundCloud API unavailable')); };
        document.head.appendChild(s);
      });
      return scLoading;
    }

    function playSoundCloud(track, idx) {
      ensureSoundCloudApi().then(function () {
        if (activeIdx !== idx) return;
        const loadTarget = function () {
          scWidget.load(track.trackUrl, {
            auto_play: true,
            show_artwork: false,
            buying: false,
            sharing: false,
            download: false,
            callback: function () {
              if (activeIdx !== idx) return;
              applyVolume();
              try { scWidget.play(); } catch {}
            }
          });
        };
        if (!scInitialized) {
          scInitialized = true;
          scPendingTrack = track;
          scFrame.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(track.trackUrl) + '&auto_play=true';
          scWidget = window.SC.Widget(scFrame);
          scWidget.bind(window.SC.Widget.Events.READY, function () {
            applyVolume();
            if (scPendingTrack && TRACKS[activeIdx] === scPendingTrack) {
              try { scWidget.play(); } catch {}
            }
          });
          scWidget.bind(window.SC.Widget.Events.PLAY, function () {
            const cur = TRACKS[activeIdx];
            if (!cur || cur.playbackType !== 'soundcloud') return;
            isPlaying = true;
            miniSub.textContent = cur.artist;
            updateUiState();
          });
          scWidget.bind(window.SC.Widget.Events.PAUSE, function () {
            const cur = TRACKS[activeIdx];
            if (!cur || cur.playbackType !== 'soundcloud') return;
            if (Date.now() < switchSuppressUntil) return;
            isPlaying = false;
            updateUiState();
          });
          scWidget.bind(window.SC.Widget.Events.PLAY_PROGRESS, function (ev) {
            const cur = TRACKS[activeIdx];
            if (!cur || cur.playbackType !== 'soundcloud') return;
            const posSec = (ev && ev.currentPosition ? ev.currentPosition : 0) / 1000;
            updateProgress(posSec, durSec || cur.durationSec || 0);
          });
          scWidget.bind(window.SC.Widget.Events.FINISH, function () {
            playNext();
          });
        } else {
          scPendingTrack = track;
          loadTarget();
        }
      }).catch(function () {
        if (activeIdx === idx) {
          isPlaying = false;
          miniSub.textContent = 'Needs internet to stream SoundCloud';
          updateUiState();
        }
      });
    }

    audioEl.addEventListener('loadedmetadata', function () {
      const cur = TRACKS[activeIdx];
      if (!cur || cur.playbackType !== 'audio') return;
      updateProgress(audioEl.currentTime, audioEl.duration || cur.durationSec || 0);
    });
    audioEl.addEventListener('timeupdate', function () {
      const cur = TRACKS[activeIdx];
      if (!cur || cur.playbackType !== 'audio') return;
      updateProgress(audioEl.currentTime, audioEl.duration || cur.durationSec || 0);
    });
    audioEl.addEventListener('play', function () {
      const cur = TRACKS[activeIdx];
      if (!cur || cur.playbackType !== 'audio') return;
      isPlaying = true;
      miniSub.textContent = cur.artist + (cur.isPreview ? ' · 30s Preview' : '');
      updateUiState();
    });
    audioEl.addEventListener('pause', function () {
      const cur = TRACKS[activeIdx];
      if (!cur || cur.playbackType !== 'audio') return;
      if (Date.now() < switchSuppressUntil) return;
      isPlaying = false;
      updateUiState();
    });
    audioEl.addEventListener('ended', function () {
      const cur = TRACKS[activeIdx];
      if (!cur || cur.playbackType !== 'audio') return;
      playNext();
    });
    audioEl.addEventListener('error', function () {
      const cur = TRACKS[activeIdx];
      if (!cur || cur.playbackType !== 'audio') return;
      isPlaying = false;
      miniSub.textContent = 'Could not load audio stream';
      updateUiState();
    });

    function loadAndPlayTrack(idx) {
      if (idx < 0 || idx >= TRACKS.length) return;
      const track = TRACKS[idx];
      switchSuppressUntil = Date.now() + 2500;
      stopAllEngines();

      activeIdx = idx;
      isPlaying = true;
      curSec = 0;
      durSec = track.durationSec || 0;
      seekBar.value = '0';
      seekBar.max = String(durSec || 100);
      curTime.textContent = '0:00';
      durTime.textContent = formatTime(durSec);

      miniTitle.textContent = track.title || 'Untitled';
      miniSub.textContent = 'Loading ' + (track.sourceName || 'stream') + '...';
      renderMiniArtwork(track.artwork);
      miniPlayer.classList.add('show');
      syncMiniHeight();
      updateUiState();

      if (track.playbackType === 'youtube' && track.playbackId) {
        playYouTube(track, idx);
      } else if (track.playbackType === 'soundcloud' && track.trackUrl) {
        playSoundCloud(track, idx);
      } else if (track.streamUrl) {
        applyVolume();
        audioEl.src = track.streamUrl;
        audioEl.play().catch(function () {
          if (activeIdx === idx) {
            isPlaying = false;
            miniSub.textContent = 'Tap play to start audio';
            updateUiState();
          }
        });
      }
    }

    function togglePlayPause() {
      if (!TRACKS.length) return;
      if (activeIdx < 0) {
        loadAndPlayTrack(0);
        return;
      }
      const track = TRACKS[activeIdx];
      if (isPlaying) {
        isPlaying = false;
        updateUiState();
        if (track.playbackType === 'youtube') {
          try { if (ytPlayer && ytPlayer.pauseVideo) ytPlayer.pauseVideo(); } catch {}
        } else if (track.playbackType === 'soundcloud') {
          try { if (scWidget && scWidget.pause) scWidget.pause(); } catch {}
        } else {
          try { audioEl.pause(); } catch {}
        }
      } else {
        isPlaying = true;
        updateUiState();
        if (track.playbackType === 'youtube') {
          try {
            if (ytPlayer && ytPlayer.playVideo) ytPlayer.playVideo();
            else playYouTube(track, activeIdx);
          } catch {}
        } else if (track.playbackType === 'soundcloud') {
          try {
            if (scWidget && scWidget.play) scWidget.play();
            else playSoundCloud(track, activeIdx);
          } catch {}
        } else {
          audioEl.play().catch(function () {
            isPlaying = false;
            updateUiState();
          });
        }
      }
    }

    function playNext() {
      if (!TRACKS.length) return;
      loadAndPlayTrack((activeIdx + 1) % TRACKS.length);
    }

    function playPrev() {
      if (!TRACKS.length) return;
      if (curSec > 3) {
        seekTo(0);
        return;
      }
      loadAndPlayTrack((activeIdx - 1 + TRACKS.length) % TRACKS.length);
    }

    function seekTo(sec) {
      if (activeIdx < 0) return;
      const track = TRACKS[activeIdx];
      const clamped = Math.max(0, Math.min(durSec || sec, sec));
      curSec = clamped;
      curTime.textContent = formatTime(clamped);
      if (track.playbackType === 'youtube') {
        try { if (ytPlayer && ytPlayer.seekTo) ytPlayer.seekTo(clamped, true); } catch {}
      } else if (track.playbackType === 'soundcloud') {
        try { if (scWidget && scWidget.seekTo) scWidget.seekTo(clamped * 1000); } catch {}
      } else {
        try { audioEl.currentTime = clamped; } catch {}
      }
    }

    playPauseBtn.addEventListener('click', togglePlayPause);
    nextTrackBtn.addEventListener('click', playNext);
    prevTrackBtn.addEventListener('click', playPrev);

    seekBar.addEventListener('input', function () {
      isSeeking = true;
      curTime.textContent = formatTime(Number(seekBar.value));
    });
    seekBar.addEventListener('change', function () {
      isSeeking = false;
      seekTo(Number(seekBar.value));
    });

    volBar.addEventListener('input', function () {
      volume = Number(volBar.value);
      if (volume > 0 && isMuted) isMuted = false;
      applyVolume();
      updateUiState();
    });
    muteBtn.addEventListener('click', function () {
      isMuted = !isMuted;
      applyVolume();
      updateUiState();
    });

    trackCount.textContent = TRACKS.length + (TRACKS.length === 1 ? ' song' : ' songs') + ' · streams online';

    if (!TRACKS.length) {
      emptyMusic.style.display = 'block';
    } else {
      miniPlayer.classList.add('show');
      miniTitle.textContent = TRACKS[0].title || 'Ready';
      miniSub.textContent = TRACKS[0].artist || 'Tap play to listen';
      renderMiniArtwork(TRACKS[0].artwork);
      syncMiniHeight();

      TRACKS.forEach(function (track, idx) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'track-row';

        const art = document.createElement('div');
        art.className = 'track-art';
        if (track.artwork) {
          const img = document.createElement('img');
          img.src = track.artwork;
          img.alt = '';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          img.onerror = function () { art.innerHTML = SHARD_SVG; };
          art.appendChild(img);
        } else {
          art.innerHTML = SHARD_SVG;
        }

        const info = document.createElement('div');
        info.className = 'track-info';
        const tTitle = document.createElement('div');
        tTitle.className = 'track-title';
        tTitle.textContent = track.title || 'Untitled';
        const tArtist = document.createElement('div');
        tArtist.className = 'track-artist';
        tArtist.textContent = track.artist || 'Unknown Artist';
        info.appendChild(tTitle);
        info.appendChild(tArtist);

        const right = document.createElement('div');
        right.className = 'track-right';

        const badge = document.createElement('span');
        badge.className = 'badge ' + (track.isPreview ? 'badge-preview' : 'badge-web');
        badge.textContent = track.isPreview ? 'Preview' : (track.sourceName || 'Music');

        const dur = document.createElement('span');
        dur.className = 'track-dur';
        dur.textContent = track.durationSec > 0 ? formatTime(track.durationSec) : '--:--';

        const pill = document.createElement('span');
        pill.className = 'track-play-pill';
        pill.textContent = '▶';

        right.appendChild(badge);
        right.appendChild(dur);
        right.appendChild(pill);

        row.appendChild(art);
        row.appendChild(info);
        row.appendChild(right);
        row.addEventListener('click', function () {
          if (activeIdx === idx) togglePlayPause();
          else loadAndPlayTrack(idx);
        });

        trackRows.push({ row: row, pill: pill });
        trackList.appendChild(row);
      });

      const musicSearchWrap = document.getElementById('musicSearchWrap');
      const musicSearchInput = document.getElementById('musicSearchInput');
      const musicSearchClear = document.getElementById('musicSearchClear');
      if (TRACKS.length < 3 && musicSearchWrap) {
        musicSearchWrap.style.display = 'none';
      }
      if (musicSearchInput && musicSearchClear) {
        const applyMusicFilter = function () {
          const mq = (musicSearchInput.value || '').trim().toLowerCase();
          musicSearchClear.classList.toggle('show', mq.length > 0);
          let shown = 0;
          TRACKS.forEach(function (track, idx) {
            const match =
              !mq ||
              String(track.title || '').toLowerCase().indexOf(mq) !== -1 ||
              String(track.artist || '').toLowerCase().indexOf(mq) !== -1;
            if (trackRows[idx]) {
              trackRows[idx].row.style.display = match ? 'flex' : 'none';
            }
            if (match) shown++;
          });
          emptyMusic.style.display = shown === 0 ? 'block' : 'none';
          if (shown === 0) emptyMusic.textContent = 'No songs match your search.';
        };
        musicSearchInput.addEventListener('input', applyMusicFilter);
        musicSearchClear.addEventListener('click', function () {
          musicSearchInput.value = '';
          applyMusicFilter();
        });
      }
    }

    // ---- Sync-Aware Account Sign-In & Cloud Progress (ONLY active if main Amethyst site responds to /api/lite/ping) ----
    var syncAvailable = false;
    var syncUser = null;
    var progressByGameId = {};
    var favoriteGameIds = {};

    const liteAccountBtn = document.getElementById('liteAccountBtn');
    const liteAccountDot = document.getElementById('liteAccountDot');
    const liteAccountLabel = document.getElementById('liteAccountLabel');
    const liteSignInModal = document.getElementById('liteSignInModal');
    const liteSignedOutPane = document.getElementById('liteSignedOutPane');
    const liteSignedInPane = document.getElementById('liteSignedInPane');
    const liteSignedInText = document.getElementById('liteSignedInText');
    const liteAuthUser = document.getElementById('liteAuthUser');
    const liteAuthPass = document.getElementById('liteAuthPass');
    const liteAuthError = document.getElementById('liteAuthError');
    const liteSkipSyncBtn = document.getElementById('liteSkipSyncBtn');
    const liteLoginBtn = document.getElementById('liteLoginBtn');
    const liteCloseModalBtn = document.getElementById('liteCloseModalBtn');
    const liteRefreshSyncBtn = document.getElementById('liteRefreshSyncBtn');
    const liteLogoutBtn = document.getElementById('liteLogoutBtn');
    const liteSaveBtn = document.getElementById('liteSaveBtn');
    const liteSaveDrawer = document.getElementById('liteSaveDrawer');
    const liteSaveLabel = document.getElementById('liteSaveLabel');
    const liteSaveNote = document.getElementById('liteSaveNote');
    const liteSaveSubmit = document.getElementById('liteSaveSubmit');
    const liteSaveStatus = document.getElementById('liteSaveStatus');

    function safeStorageGet(k) {
      try { return window.localStorage.getItem(k); } catch (e) { return null; }
    }
    function safeStorageSet(k, v) {
      try { window.localStorage.setItem(k, v); } catch (e) {}
    }
    function safeStorageRemove(k) {
      try { window.localStorage.removeItem(k); } catch (e) {}
    }

    function toSafeGameDocIdLite(rawId) {
      const input = String(rawId || 'game').trim() || 'game';
      const cleaned = input.replace(/[^a-zA-Z0-9_.\-]/g, '_').replace(/_+/g, '_');
      if (cleaned === input && cleaned.length <= 120) return cleaned;
      let hash = 2166136261;
      for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      const suffix = (hash >>> 0).toString(36);
      const base = cleaned.slice(0, Math.max(1, 120 - suffix.length - 1));
      return base + '_' + suffix;
    }

    function firestoreBaseUrl() {
      if (!SYNC_CONFIG || !SYNC_CONFIG.projectId || !SYNC_CONFIG.apiKey) return '';
      const dbId = SYNC_CONFIG.dbId || '(default)';
      return 'https://firestore.googleapis.com/v1/projects/' +
        encodeURIComponent(SYNC_CONFIG.projectId) +
        '/databases/' + encodeURIComponent(dbId) + '/documents';
    }

    function fsStr(v) { return { stringValue: String(v || '') }; }
    function fsNum(v) { return { integerValue: String(Math.max(0, Math.round(Number(v) || 0))) }; }
    function readFsStr(f) { return f && typeof f.stringValue === 'string' ? f.stringValue : ''; }
    function readFsNum(f) { return f ? Number(f.integerValue || f.doubleValue || 0) : 0; }

    function updateAccountUi() {
      if (!liteAccountBtn) return;
      if (!syncAvailable) {
        liteAccountBtn.classList.remove('visible');
        return;
      }
      liteAccountBtn.classList.add('visible');
      if (syncUser && syncUser.username) {
        liteAccountDot.style.display = 'inline-block';
        liteAccountLabel.textContent = '@' + syncUser.username;
        liteSignedOutPane.style.display = 'none';
        liteSignedInPane.style.display = 'flex';
        liteSignedInText.textContent = 'Signed in as @' + syncUser.username + ' · Syncing with Amethyst';
        if (liteSaveBtn && currentOpenGame) liteSaveBtn.style.display = 'inline-flex';
      } else {
        liteAccountDot.style.display = 'none';
        liteAccountLabel.textContent = 'Sign In';
        liteSignedOutPane.style.display = 'flex';
        liteSignedInPane.style.display = 'none';
        if (liteSaveBtn) liteSaveBtn.style.display = 'none';
      }
    }

    function openSyncModal() {
      if (!syncAvailable || !liteSignInModal) return;
      if (liteAuthError) liteAuthError.textContent = '';
      updateAccountUi();
      liteSignInModal.classList.add('open');
    }

    function closeSyncModal() {
      if (liteSignInModal) liteSignInModal.classList.remove('open');
    }

    async function pullAccountSyncData() {
      if (!syncUser || !syncUser.username) return;
      const base = firestoreBaseUrl();
      if (!base) return;
      const userLower = syncUser.username.toLowerCase();
      const keyQ = '?key=' + encodeURIComponent(SYNC_CONFIG.apiKey);

      try {
        const res = await fetch(base + '/accounts/' + encodeURIComponent(userLower) + '/gameProgress' + keyQ + '&pageSize=100');
        if (res.ok) {
          const data = await res.json();
          const nextMap = {};
          if (Array.isArray(data.documents)) {
            data.documents.forEach(function (docObj) {
              const f = docObj.fields || {};
              const gid = readFsStr(f.gameId);
              if (gid) {
                nextMap[gid] = {
                  gameId: gid,
                  title: readFsStr(f.title),
                  playedCount: readFsNum(f.playedCount),
                  lastPlayed: readFsStr(f.lastPlayed),
                  progressLabel: readFsStr(f.progressLabel),
                  note: readFsStr(f.note),
                  saveData: readFsStr(f.saveData),
                  updatedAt: readFsStr(f.updatedAt),
                };
              }
            });
          }
          progressByGameId = nextMap;
        }
      } catch (e) {}

      try {
        const libRes = await fetch(base + '/accounts/' + encodeURIComponent(userLower) + '/library/state' + keyQ);
        if (libRes.ok) {
          const libData = await libRes.json();
          const favMap = libData.fields && libData.fields.favorites && libData.fields.favorites.mapValue && libData.fields.favorites.mapValue.fields;
          const nextFavs = {};
          if (favMap) {
            Object.keys(favMap).forEach(function (k) {
              const gFields = favMap[k] && favMap[k].mapValue && favMap[k].mapValue.fields;
              const gid = gFields ? readFsStr(gFields.id) : '';
              if (gid) nextFavs[gid] = true;
            });
          }
          favoriteGameIds = nextFavs;
        }
      } catch (e) {}

      renderGames();
    }

    function loadProgressIntoDrawer(game) {
      if (!liteSaveLabel || !liteSaveNote) return;
      const rec = progressByGameId[game.id];
      liteSaveLabel.value = rec && rec.progressLabel ? rec.progressLabel : '';
      liteSaveNote.value = rec && rec.note ? rec.note : '';
    }

    async function saveLiteProgressRecord(game, extraLabel, extraNote, includeStorage) {
      if (!syncAvailable || !syncUser || !syncUser.username || !game) return false;
      const base = firestoreBaseUrl();
      if (!base) return false;
      const userLower = syncUser.username.toLowerCase();
      const docId = toSafeGameDocIdLite(game.id);
      const prev = progressByGameId[game.id] || { playedCount: 0 };
      const nowIso = new Date().toISOString();

      const fields = {
        gameId: fsStr(String(game.id || '').slice(0, 160)),
        title: fsStr(String(game.title || 'Game').slice(0, 160)),
        playedCount: fsNum(includeStorage ? Math.max(1, prev.playedCount || 0) : ((prev.playedCount || 0) + 1)),
        lastPlayed: fsStr(nowIso),
        updatedAt: fsStr(nowIso),
      };

      const labelVal = typeof extraLabel === 'string' ? extraLabel.trim().slice(0, 80) : (prev.progressLabel || '');
      const noteVal = typeof extraNote === 'string' ? extraNote.trim().slice(0, 1000) : (prev.note || '');
      if (labelVal) fields.progressLabel = fsStr(labelVal);
      if (noteVal) fields.note = fsStr(noteVal);

      if (includeStorage) {
        let saveStr = prev.saveData || '';
        try {
          const st = frame && frame.contentWindow ? frame.contentWindow.localStorage : null;
          if (st) {
            const snap = {};
            let total = 2;
            let count = 0;
            for (let i = 0; i < st.length; i++) {
              const k = st.key(i);
              if (!k || k.indexOf('amethyst_lite_') === 0 || k.indexOf('atlas_') === 0) continue;
              const v = st.getItem(k);
              if (v === null) continue;
              const cost = k.length + v.length + 8;
              if (total + cost > 160000) continue;
              snap[k] = v;
              total += cost;
              count++;
            }
            if (count > 0) saveStr = JSON.stringify(snap);
          }
        } catch (e) {}
        if (saveStr && saveStr.length <= 180000) {
          fields.saveData = fsStr(saveStr);
        }
      } else if (prev.saveData && prev.saveData.length <= 180000) {
        fields.saveData = fsStr(prev.saveData);
      }

      const url = base + '/accounts/' + encodeURIComponent(userLower) +
        '/gameProgress/' + encodeURIComponent(docId) +
        '?key=' + encodeURIComponent(SYNC_CONFIG.apiKey);

      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: fields }),
      });
      if (!res.ok) return false;

      progressByGameId[game.id] = {
        gameId: game.id,
        title: game.title,
        playedCount: readFsNum(fields.playedCount),
        lastPlayed: nowIso,
        progressLabel: labelVal,
        note: noteVal,
        saveData: fields.saveData ? readFsStr(fields.saveData) : undefined,
        updatedAt: nowIso,
      };
      renderGames();
      return true;
    }

    function recordLiteGamePlay(game) {
      saveLiteProgressRecord(game, undefined, undefined, false).catch(function () {});
    }

    if (liteAccountBtn) liteAccountBtn.addEventListener('click', openSyncModal);
    if (liteSkipSyncBtn) {
      liteSkipSyncBtn.addEventListener('click', function () {
        safeStorageSet('amethyst_lite_skip_sync', '1');
        closeSyncModal();
      });
    }
    if (liteCloseModalBtn) liteCloseModalBtn.addEventListener('click', closeSyncModal);
    if (liteRefreshSyncBtn) {
      liteRefreshSyncBtn.addEventListener('click', async function () {
        liteRefreshSyncBtn.textContent = 'Syncing...';
        await pullAccountSyncData();
        liteRefreshSyncBtn.textContent = 'Sync Now';
      });
    }
    if (liteLogoutBtn) {
      liteLogoutBtn.addEventListener('click', function () {
        syncUser = null;
        progressByGameId = {};
        favoriteGameIds = {};
        safeStorageRemove('amethyst_lite_user');
        updateAccountUi();
        renderGames();
        closeSyncModal();
      });
    }
    if (liteLoginBtn) {
      liteLoginBtn.addEventListener('click', async function () {
        const u = (liteAuthUser.value || '').trim();
        const p = liteAuthPass.value || '';
        if (!u || !p) {
          liteAuthError.textContent = 'Enter both username and password.';
          return;
        }
        liteAuthError.textContent = '';
        liteLoginBtn.disabled = true;
        liteLoginBtn.textContent = 'Signing In...';
        try {
          const base = firestoreBaseUrl();
          const res = await fetch(
            base + '/accounts/' + encodeURIComponent(u.toLowerCase()) +
            '?key=' + encodeURIComponent(SYNC_CONFIG.apiKey)
          );
          if (!res.ok) {
            liteAuthError.textContent = 'Account not found on Amethyst.';
            return;
          }
          const docData = await res.json();
          const f = docData.fields || {};
          const storedPass = readFsStr(f.password);
          if (storedPass !== p) {
            liteAuthError.textContent = 'Incorrect password.';
            return;
          }
          const displayName = readFsStr(f.username) || u;
          syncUser = { username: displayName };
          safeStorageSet('amethyst_lite_user', JSON.stringify(syncUser));
          safeStorageRemove('amethyst_lite_skip_sync');
          liteAuthPass.value = '';
          updateAccountUi();
          await pullAccountSyncData();
          closeSyncModal();
        } catch (err) {
          liteAuthError.textContent = 'Could not reach Amethyst accounts right now.';
        } finally {
          liteLoginBtn.disabled = false;
          liteLoginBtn.textContent = 'Sign In & Sync';
        }
      });
    }
    if (liteSaveBtn && liteSaveDrawer) {
      liteSaveBtn.addEventListener('click', function () {
        liteSaveDrawer.classList.toggle('open');
        if (liteSaveStatus) liteSaveStatus.textContent = '';
      });
    }
    if (liteSaveSubmit) {
      liteSaveSubmit.addEventListener('click', async function () {
        if (!currentOpenGame || !syncUser) return;
        liteSaveSubmit.disabled = true;
        liteSaveStatus.textContent = 'Saving to your account...';
        try {
          const ok = await saveLiteProgressRecord(
            currentOpenGame,
            liteSaveLabel.value,
            liteSaveNote.value,
            true
          );
          liteSaveStatus.textContent = ok
            ? 'Saved and synced to your Amethyst account!'
            : 'Could not save right now.';
        } catch (e) {
          liteSaveStatus.textContent = 'Could not save right now.';
        } finally {
          liteSaveSubmit.disabled = false;
        }
      });
    }

    (function probeSyncAvailability() {
      if (!SYNC_CONFIG || !SYNC_CONFIG.origin || !SYNC_CONFIG.projectId || !SYNC_CONFIG.apiKey) return;
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ac ? setTimeout(function () { ac.abort(); }, 2500) : null;
      fetch(SYNC_CONFIG.origin + '/api/lite/ping', {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: ac ? ac.signal : undefined,
      })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (timer) clearTimeout(timer);
          if (!data || !data.ok || !data.sync) return;
          syncAvailable = true;
          try {
            const rawSaved = safeStorageGet('amethyst_lite_user');
            if (rawSaved) {
              const parsed = JSON.parse(rawSaved);
              if (parsed && parsed.username) syncUser = parsed;
            }
          } catch (e) {}
          updateAccountUi();
          if (syncUser) {
            pullAccountSyncData();
          } else if (safeStorageGet('amethyst_lite_skip_sync') !== '1') {
            openSyncModal();
          }
        })
        .catch(function () {
          if (timer) clearTimeout(timer);
          // Normal site unreachable: stay 100% offline with zero sign-in prompt
        });
    })();
  </script>
</body>
</html>`;
  }

  app.post('/api/export-lite-html', async (req, res) => {
    try {
      const rawGames = Array.isArray(req.body?.games) ? (req.body.games as ExportGameInput[]) : [];
      const rawTracks = Array.isArray(req.body?.tracks) ? (req.body.tracks as ExportTrackInput[]) : [];

      if (rawGames.length === 0 && rawTracks.length === 0) {
        return res.status(400).json({ error: 'Select at least one game or song to include.' });
      }
      if (rawGames.length > 12) {
        return res.status(400).json({ error: 'You can include up to 12 games per download.' });
      }
      if (rawTracks.length > 12) {
        return res.status(400).json({ error: 'You can include up to 12 songs per download.' });
      }

      const MAX_TOTAL_BYTES = 22 * 1024 * 1024;
      let totalEmbeddedBytes = 0;
      let skippedGamesCount = 0;

      let faviconDataUri = '';
      try {
        const favPath = path.join(__dirname, 'public', 'favicon.svg');
        if (fs.existsSync(favPath)) {
          const favBuf = fs.readFileSync(favPath);
          faviconDataUri = `data:image/svg+xml;base64,${favBuf.toString('base64')}`;
        }
      } catch {}

      const exported: ExportedGameRecord[] = [];
      for (let i = 0; i < rawGames.length; i++) {
        const g = rawGames[i] || {};
        const title = String(g.title || 'Game').trim().slice(0, 120) || 'Game';
        const sourceName = String(g.sourceName || g.source || 'Amethyst').trim().slice(0, 40);
        const genre = String(g.genre || 'Game').trim().slice(0, 40);
        const thumbnailData = await fetchInlineThumbDataUri(g);

        const parsedProxy = parseCatalogProxyPath(String(g.proxyPath || ''));
        if (parsedProxy) {
          const safeUrl = resolveSafeSourceUrl(parsedProxy.source, parsedProxy.remainder);
          if (safeUrl) {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 12000);
            try {
              const upstream = await fetch(safeUrl.toString(), {
                signal: ac.signal,
                redirect: 'manual',
                headers: {
                  'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                  Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
                },
              });
              if (upstream.ok) {
                const ct = guessMimeType(safeUrl.pathname, upstream.headers.get('content-type') || '');
                if (ct.toLowerCase().includes('text/html')) {
                  const rawHtml = await upstream.text();
                  const standalone = isStrictlyStandaloneHtml(rawHtml);
                  let cleanedHtml = stripTrackersFromGameHtml(rawHtml);
                  if (!standalone && !/<base\b/i.test(cleanedHtml)) {
                    const baseDir = new URL('./', safeUrl.toString()).toString();
                    const baseTag = `<base href="${escapeHtmlAttrLite(baseDir)}">`;
                    cleanedHtml = /<head[^>]*>/i.test(cleanedHtml)
                      ? cleanedHtml.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`)
                      : `<head>${baseTag}</head>${cleanedHtml}`;
                  }
                  const byteLen = Buffer.byteLength(cleanedHtml, 'utf8');
                  if (
                    byteLen > 0 &&
                    byteLen <= MAX_LITE_GAME_BYTES &&
                    totalEmbeddedBytes + byteLen <= MAX_TOTAL_BYTES
                  ) {
                    totalEmbeddedBytes += byteLen;
                    exported.push({
                      id: String(g.id || `game-${i}`).slice(0, 120),
                      title,
                      sourceName,
                      genre,
                      thumbnailData,
                      mode: standalone ? 'embedded' : 'online-assets',
                      embeddedHtmlBase64: Buffer.from(cleanedHtml, 'utf8').toString('base64'),
                      launchUrl: safeUrl.toString(),
                    });
                    continue;
                  }
                }
              }
            } catch {
              // Fall back to direct URL below
            } finally {
              clearTimeout(timer);
            }
          }
        }

        const safeLaunch = sanitizeHttpUrlLite(g.url);
        if (safeLaunch) {
          exported.push({
            id: String(g.id || `game-${i}`).slice(0, 120),
            title,
            sourceName,
            genre,
            thumbnailData,
            mode: 'link',
            launchUrl: safeLaunch,
          });
        } else {
          skippedGamesCount++;
        }
      }

      // Export music tracks in small parallel batches so Spotify/Apple/Deezer tracks resolve to playable streams
      const exportOneTrack = async (t: ExportTrackInput, i: number): Promise<ExportedTrackRecord | null> => {
        const title = String(t?.title || 'Untitled').trim().slice(0, 140) || 'Untitled';
        const artist = String(t?.artist || 'Unknown Artist').trim().slice(0, 120) || 'Unknown Artist';
        const sourceName = String(t?.sourceName || t?.source || 'Music').trim().slice(0, 32);
        const artwork = sanitizeTrackArtworkLite(t?.artwork);
        const durationSec = Math.max(0, Math.min(7200, Math.round(Number(t?.durationSec) || 0)));
        const id = String(t?.id || `track-${i}`).slice(0, 120);
        const pType = String(t?.playbackType || '').toLowerCase();

        if (pType === 'youtube') {
          const ytId = sanitizeYouTubeIdLite(t?.playbackId);
          if (!ytId) return null;
          return { id, title, artist, artwork, durationSec, sourceName, playbackType: 'youtube', playbackId: ytId };
        }

        if (pType === 'soundcloud') {
          const scUrl = sanitizeSoundCloudUrlLite(t?.sourceUrl);
          if (!scUrl) return null;
          return { id, title, artist, artwork, durationSec, sourceName, playbackType: 'soundcloud', trackUrl: scUrl };
        }

        if (pType === 'audio') {
          const sUrl = sanitizeHttpUrlLite(t?.streamUrl);
          if (!sUrl) return null;
          return { id, title, artist, artwork, durationSec, sourceName, playbackType: 'audio', streamUrl: sUrl };
        }

        // Resolve Spotify / Apple Music / Deezer tracks right now so the downloaded HTML needs no /api backend
        const resolved = await resolveMusicStreamCore({
          title,
          artist,
          expectedDurationSec: durationSec,
        });

        if (resolved.playbackType === 'youtube') {
          const ytId = sanitizeYouTubeIdLite(resolved.playbackId);
          if (ytId) {
            return {
              id,
              title,
              artist,
              artwork,
              durationSec: resolved.durationSec || durationSec,
              sourceName,
              playbackType: 'youtube',
              playbackId: ytId,
            };
          }
        } else if (resolved.playbackType === 'audio') {
          const sUrl = sanitizeHttpUrlLite(resolved.streamUrl);
          if (sUrl) {
            return {
              id,
              title,
              artist,
              artwork,
              durationSec: resolved.durationSec || durationSec,
              sourceName,
              playbackType: 'audio',
              streamUrl: sUrl,
            };
          }
        }

        // Fallback to sanitized preview URL if available
        const preview = sanitizeHttpUrlLite(t?.previewUrl);
        if (preview) {
          return {
            id,
            title,
            artist,
            artwork,
            durationSec: 30,
            sourceName,
            playbackType: 'audio',
            streamUrl: preview,
            isPreview: true,
          };
        }

        return null;
      };

      const exportedTracks: ExportedTrackRecord[] = [];
      for (let i = 0; i < rawTracks.length; i += 4) {
        const batch = rawTracks.slice(i, i + 4);
        const results = await Promise.all(batch.map((t, offset) => exportOneTrack(t || {}, i + offset)));
        for (const r of results) {
          if (r) exportedTracks.push(r);
        }
      }

      if (exported.length === 0 && exportedTracks.length === 0) {
        return res.status(400).json({ error: 'None of the selected games or songs could be exported.' });
      }

      const offlineCount = exported.filter((g) => g.mode === 'embedded').length;
      const ICON_PRESET_MAP: Record<string, { url: string; mime: string }> = {
        classroom: { url: 'https://ssl.gstatic.com/classroom/favicon.png', mime: 'image/png' },
        drive: { url: 'https://ssl.gstatic.com/images/branding/product/1x/drive_2020q4_32dp.png', mime: 'image/png' },
        docs: { url: 'https://ssl.gstatic.com/docs/documents/images/kix-favicon7.ico', mime: 'image/x-icon' },
        notes: { url: 'https://ssl.gstatic.com/keep/keep_2020q4v2.ico', mime: 'image/x-icon' },
      };
      const rawCustomTitle = typeof req.body?.customTitle === 'string' ? req.body.customTitle : '';
      const cleanCustomTitle = rawCustomTitle.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60) || 'Amethyst Lite';
      const rawCustomIcon = typeof req.body?.customIcon === 'string' ? req.body.customIcon.trim() : '';
      let resolvedCustomIcon = '';
      let resolvedCustomIconMime = '';
      if (ICON_PRESET_MAP[rawCustomIcon]) {
        resolvedCustomIcon = ICON_PRESET_MAP[rawCustomIcon].url;
        resolvedCustomIconMime = ICON_PRESET_MAP[rawCustomIcon].mime;
      } else if (rawCustomIcon.startsWith('data:image/') && rawCustomIcon.length < 120000) {
        resolvedCustomIcon = rawCustomIcon;
      } else if (rawCustomIcon && rawCustomIcon !== 'amethyst') {
        const safeIconUrl = sanitizeHttpUrlLite(rawCustomIcon);
        if (safeIconUrl) resolvedCustomIcon = safeIconUrl;
      }

      let safeSyncOrigin = '';
      const rawSyncOrigin = typeof req.body?.syncOrigin === 'string' ? req.body.syncOrigin.trim() : '';
      if (rawSyncOrigin) {
        try {
          const u = new URL(rawSyncOrigin);
          if (u.protocol === 'https:' || u.protocol === 'http:') {
            safeSyncOrigin = u.origin;
          }
        } catch {}
      }
      if (!safeSyncOrigin && req.get('host')) {
        const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol;
        try {
          const u = new URL(`${proto}://${req.get('host')}`);
          if (u.protocol === 'https:' || u.protocol === 'http:') {
            safeSyncOrigin = u.origin;
          }
        } catch {}
      }

      const syncConfig =
        safeSyncOrigin && firebaseAppletCfg?.projectId && firebaseAppletCfg?.apiKey
          ? {
              origin: safeSyncOrigin,
              projectId: firebaseAppletCfg.projectId,
              dbId: firebaseAppletCfg.firestoreDatabaseId || '(default)',
              apiKey: firebaseAppletCfg.apiKey,
            }
          : null;

      const htmlDoc = buildAmethystLiteHtml(exported, exportedTracks, faviconDataUri, {
        customTitle: cleanCustomTitle,
        customIcon: resolvedCustomIcon || undefined,
        customIconMime: resolvedCustomIconMime || undefined,
        syncConfig,
      });

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="amethyst-lite.html"');
      res.setHeader('X-Amethyst-Embedded-Count', String(offlineCount));
      res.setHeader('X-Amethyst-Total-Count', String(exported.length));
      res.setHeader('X-Amethyst-Skipped-Count', String(skippedGamesCount));
      res.setHeader('X-Amethyst-Track-Count', String(exportedTracks.length));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Amethyst-Embedded-Count, X-Amethyst-Total-Count, X-Amethyst-Skipped-Count, X-Amethyst-Track-Count, Content-Length, Content-Range, Accept-Ranges'
      );
      return res.send(htmlDoc);
    } catch (err: any) {
      console.error('Export lite HTML error:', err?.message || err);
      return res.status(500).json({ error: 'Failed to generate HTML file.' });
    }
  });

  // ============================================================
  // HOMEBREW HUB (Open-Source GB / GBC / GBA / NES Game Browser)
  // ============================================================
  const HOMEBREW_ORIGIN = 'https://hh3.gbdev.io';
  const HOMEBREW_ALLOWED_PLATFORMS = new Set(['GB', 'GBC', 'GBA', 'NES']);
  const HOMEBREW_ALLOWED_BASEPATHS = new Set(['database-gb', 'database-gbc', 'database-gba', 'database-nes']);
  const HOMEBREW_ALLOWED_ROM_EXT = /\.(gb|gbc|gba|nes|zip)$/i;
  const HOMEBREW_ALLOWED_IMG_EXT = /\.(png|jpg|jpeg|webp|gif)$/i;
  const HOMEBREW_SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

  function resolveSafeHomebrewStaticUrl(
    basepath: string,
    slug: string,
    file: string,
    kind: 'rom' | 'img'
  ): URL | null {
    if (!HOMEBREW_ALLOWED_BASEPATHS.has(basepath)) return null;
    if (!slug || !HOMEBREW_SAFE_SEGMENT.test(slug) || slug.includes('..')) return null;
    if (!file || !HOMEBREW_SAFE_SEGMENT.test(file) || file.includes('..')) return null;
    if (kind === 'rom' && !HOMEBREW_ALLOWED_ROM_EXT.test(file)) return null;
    if (kind === 'img' && !HOMEBREW_ALLOWED_IMG_EXT.test(file)) return null;
    const target = new URL(`/static/${basepath}/entries/${slug}/${file}`, HOMEBREW_ORIGIN);
    if (target.origin !== HOMEBREW_ORIGIN) return null;
    if (!target.pathname.startsWith(`/static/${basepath}/entries/${slug}/`)) return null;
    return target;
  }

  app.get('/api/homebrew/search', async (req, res) => {
    const rawPlatform = String(req.query.platform || '').trim().toUpperCase();
    const rawQuery = String(req.query.q || '').trim().slice(0, 80);
    const rawPage = Math.max(1, Math.min(200, Number.parseInt(String(req.query.page || '1'), 10) || 1));
    const rawResults = Math.max(1, Math.min(48, Number.parseInt(String(req.query.results || '24'), 10) || 24));

    const params = new URLSearchParams();
    if (rawQuery) params.set('q', rawQuery);
    if (rawPlatform && HOMEBREW_ALLOWED_PLATFORMS.has(rawPlatform)) {
      params.set('platform', rawPlatform);
    }
    params.set('page', String(rawPage));
    params.set('results', String(rawResults));

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const upstream = await fetch(`${HOMEBREW_ORIGIN}/api/search?${params.toString()}`, {
        signal: ac.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Amethyst-Web-App/1.0',
        },
      });
      if (!upstream.ok) {
        return res.status(502).json({ error: `Homebrew catalog returned HTTP ${upstream.status}.` });
      }
      const data: any = await upstream.json();
      const rawEntries: any[] = Array.isArray(data?.entries) ? data.entries : [];

      const items = rawEntries
        .map((entry) => {
          const platform = String(entry?.platform || '').toUpperCase();
          const basepath = String(entry?.basepath || '');
          const slug = String(entry?.slug || '');
          const title = String(entry?.title || '').trim();
          if (!title || !HOMEBREW_ALLOWED_PLATFORMS.has(platform)) return null;
          if (!HOMEBREW_ALLOWED_BASEPATHS.has(basepath) || !slug) return null;

          const files: any[] = Array.isArray(entry?.files) ? entry.files : [];
          const playableFile =
            files.find((f) => f && f.default && f.playable && typeof f.filename === 'string') ||
            files.find((f) => f && f.playable && typeof f.filename === 'string') ||
            files.find((f) => f && typeof f.filename === 'string');

          const filename = playableFile ? String(playableFile.filename).trim() : '';
          if (!filename || !resolveSafeHomebrewStaticUrl(basepath, slug, filename, 'rom')) return null;

          const screenshots: string[] = Array.isArray(entry?.screenshots)
            ? entry.screenshots.filter((s: any): s is string => typeof s === 'string' && s.trim().length > 0)
            : [];
          const firstShot = screenshots.find((s) => resolveSafeHomebrewStaticUrl(basepath, slug, s, 'img'));

          const devName =
            typeof entry?.developer === 'string'
              ? entry.developer
              : typeof entry?.developer?.name === 'string'
                ? entry.developer.name
                : 'Independent';

          const romUrl = `/api/homebrew/asset?kind=rom&base=${encodeURIComponent(basepath)}&slug=${encodeURIComponent(slug)}&file=${encodeURIComponent(filename)}`;
          const thumbnailUrl = firstShot
            ? `/api/homebrew/asset?kind=img&base=${encodeURIComponent(basepath)}&slug=${encodeURIComponent(slug)}&file=${encodeURIComponent(firstShot)}`
            : '';

          return {
            id: `hh-${platform.toLowerCase()}-${slug}`,
            slug,
            title,
            developer: devName,
            platform,
            consoleId: platform.toLowerCase() as 'gb' | 'gbc' | 'gba' | 'nes',
            license: typeof entry?.gameLicense === 'string' ? entry.gameLicense : 'Homebrew',
            description: typeof entry?.description === 'string' ? entry.description.slice(0, 260) : '',
            tags: Array.isArray(entry?.tags)
              ? entry.tags.filter((t: any): t is string => typeof t === 'string').slice(0, 4)
              : [],
            date: typeof entry?.date === 'string' ? entry.date : '',
            filename,
            romUrl,
            thumbnailUrl,
          };
        })
        .filter(Boolean);

      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
      return res.json({
        total: Number(data?.results || items.length),
        page: Number(data?.page_current || rawPage),
        pageTotal: Number(data?.page_total || 1),
        items,
      });
    } catch (err: any) {
      console.error('Homebrew search error:', err?.message || err);
      return res.status(502).json({ error: 'Unable to reach Homebrew Hub right now.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/homebrew/asset', async (req, res) => {
    const kind = String(req.query.kind || '').toLowerCase() === 'img' ? 'img' : 'rom';
    const basepath = String(req.query.base || '');
    const slug = String(req.query.slug || '');
    const file = String(req.query.file || '');

    const safeUrl = resolveSafeHomebrewStaticUrl(basepath, slug, file, kind);
    if (!safeUrl) {
      return res.status(400).send('Invalid homebrew asset request.');
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15000);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        signal: ac.signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'Amethyst-Web-App/1.0' },
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        return res.status(502).send('Blocked redirect from asset host.');
      }
      if (!upstream.ok) {
        return res.status(upstream.status).send('Asset not available.');
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (kind === 'img') {
        if (!ct.startsWith('image/')) {
          return res.status(502).send('Invalid image response.');
        }
        res.setHeader('Content-Type', ct);
      } else {
        res.setHeader('Content-Type', 'application/octet-stream');
      }

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (upstream.body) {
        // @ts-ignore: Readable.fromWeb supports web ReadableStream
        return Readable.fromWeb(upstream.body as any).pipe(res);
      }
      return res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (err: any) {
      if (res.headersSent) return;
      console.error('Homebrew asset error:', err?.message || err);
      return res.status(502).send('Could not load homebrew file right now.');
    } finally {
      clearTimeout(timer);
    }
  });

  // Ensure /api/* routes never fall through to Vite/SPA index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in development or serve static in production
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  // Global Error Handler to safeguard server process against any unhandled payload errors
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Server gracefully caught error:', err?.message || err);
    if (!res.headersSent) {
      res.status(err?.status || 500).json({ error: err?.message || 'Server error' });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
