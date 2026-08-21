import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSite, type AnalyzeOptions } from './analyzer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 8787);
const storageRoot = path.resolve(process.env.STORAGE_DIR || path.join(__dirname, '..', 'storage'));
const clientDist = path.resolve(process.env.CLIENT_DIST || path.join(__dirname, '..', '..', 'client', 'dist'));
const publicBase = process.env.PUBLIC_BASE_URL || '';

await fs.mkdir(storageRoot, { recursive: true });
app.disable('x-powered-by');
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true }));
app.use(express.json({ limit: '64kb' }));

const recentRequests = new Map<string, number[]>();
app.use('/api', (req, res, next) => {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const list = (recentRequests.get(key) || []).filter((t) => now - t < 60_000);
  if (list.length >= 8) return res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' });
  list.push(now); recentRequests.set(key, list); next();
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

type StoredReport = {
  sourceUrl: string;
  finalUrl: string;
  title: string;
  host: string;
  createdAt: string;
  counts: { sections: number; images: number; links: number; svg: number };
  screenshots: { label: string; file: string }[];
  sections: { id: string; label: string; selector: string; screenshot?: string; html?: string; styles?: string }[];
  assets: { label: string; file: string; kind: string }[];
};

function storedFileUrl(jobId: string, rel: string) {
  const prefix = publicBase.replace(/\/$/, '');
  return `${prefix}/api/results/${jobId}/files/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
}

function resultFromReport(jobId: string, report: StoredReport) {
  const prefix = publicBase.replace(/\/$/, '');
  return {
    jobId,
    sourceUrl: report.finalUrl || report.sourceUrl,
    title: report.title,
    host: report.host,
    createdAt: report.createdAt,
    screenshots: report.screenshots.map((item) => ({ label: item.label, url: storedFileUrl(jobId, item.file) })),
    sections: report.sections.map((item) => ({
      id: item.id, label: item.label, selector: item.selector,
      screenshotUrl: item.screenshot ? storedFileUrl(jobId, item.screenshot) : undefined,
      htmlUrl: item.html ? storedFileUrl(jobId, item.html) : undefined,
      stylesUrl: item.styles ? storedFileUrl(jobId, item.styles) : undefined,
    })),
    assets: report.assets.map((item) => ({ label: item.label, kind: item.kind, url: storedFileUrl(jobId, item.file) })),
    counts: report.counts,
    zipUrl: `${prefix}/api/results/${jobId}/download`,
    reportUrl: storedFileUrl(jobId, path.join('00_summary', 'report.json')),
  };
}

app.post('/api/analyze', async (req, res) => {
  const { url, options } = req.body as { url?: string; options?: AnalyzeOptions };
  if (!url || typeof url !== 'string' || url.length > 2048) return res.status(400).json({ error: '분석할 URL을 확인해주세요.' });
  try {
    const result = await analyzeSite(url, options || {}, storageRoot, publicBase);
    res.json(result);
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : '분석 중 오류가 발생했습니다.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/history', async (_req, res) => {
  try {
    const entries = await fs.readdir(storageRoot, { withFileTypes: true });
    const items: Array<{ jobId: string; sourceUrl: string; title: string; host: string; createdAt: string }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-z0-9-]+$/i.test(entry.name)) continue;
      try {
        const raw = await fs.readFile(path.join(storageRoot, entry.name, '00_summary', 'report.json'), 'utf8');
        const report = JSON.parse(raw) as StoredReport;
        items.push({ jobId: entry.name, sourceUrl: report.finalUrl || report.sourceUrl, title: report.title, host: report.host, createdAt: report.createdAt });
      } catch {}
    }
    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    res.json(items.slice(0, 30));
  } catch {
    res.json([]);
  }
});

app.get('/api/results/:jobId', async (req, res) => {
  const jobId = String(req.params.jobId || '');
  if (!/^[a-z0-9-]+$/i.test(jobId)) return res.status(400).end();
  try {
    const raw = await fs.readFile(path.join(storageRoot, jobId, '00_summary', 'report.json'), 'utf8');
    const report = JSON.parse(raw) as StoredReport;
    res.json(resultFromReport(jobId, report));
  } catch {
    res.status(404).json({ error: '저장된 분석 결과를 찾을 수 없습니다.' });
  }
});

app.get('/api/results/:jobId/download', async (req, res) => {
  const jobId = String(req.params.jobId || '');
  if (!/^[a-z0-9-]+$/i.test(jobId)) return res.status(400).end();
  const zipPath = path.join(storageRoot, `${jobId}.zip`);
  try { await fs.access(zipPath); } catch { return res.status(404).json({ error: '결과 파일을 찾을 수 없습니다.' }); }
  res.download(zipPath, `web-reference-${jobId}.zip`);
});

app.get('/api/results/:jobId/files/*path', async (req, res) => {
  const jobId = String(req.params.jobId || '');
  if (!/^[a-z0-9-]+$/i.test(jobId)) return res.status(400).end();
  const requested = Array.isArray(req.params.path) ? req.params.path.join('/') : String(req.params.path || '');
  const root = path.resolve(storageRoot, jobId);
  const file = path.resolve(root, requested);
  if (!file.startsWith(root + path.sep) && file !== root) return res.status(403).end();
  try { await fs.access(file); } catch { return res.status(404).end(); }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const ext = path.extname(file).toLowerCase();
  if (ext === '.html' || ext === '.svg') res.type('text/plain; charset=utf-8');
  res.sendFile(file);
});

app.use(express.static(clientDist));
app.get('/*path', async (_req, res) => {
  const index = path.join(clientDist, 'index.html');
  try { await fs.access(index); return res.sendFile(index); } catch { return res.status(404).send('Client build not found. Run npm run build first.'); }
});

app.listen(port, () => console.log(`Web Reference Collector listening on http://localhost:${port}`));
