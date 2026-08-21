import { chromium, type BrowserContext, type Page } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import archiver from 'archiver';
import { createWriteStream } from 'node:fs';
import { assertPublicHttpUrl } from './security.js';

export type AnalyzeOptions = {
  fullPage?: boolean;
  sections?: boolean;
  responsive?: boolean;
  images?: boolean;
  svg?: boolean;
  html?: boolean;
  styles?: boolean;
  links?: boolean;
  text?: boolean;
};

const MAX_ASSETS = 80;
const MAX_SECTIONS = 18;
const MAX_ASSET_BYTES = 12 * 1024 * 1024;
const NAV_TIMEOUT = 35_000;

function safeName(value: string, fallback = 'item') {
  const cleaned = value.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
  return cleaned || fallback;
}

async function ensureDir(dir: string) { await fs.mkdir(dir, { recursive: true }); }
async function writeJson(file: string, data: unknown) { await ensureDir(path.dirname(file)); await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8'); }

function fileUrl(jobId: string, rel: string) {
  return `/api/results/${jobId}/files/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
}

async function safeRouteContext(context: BrowserContext) {
  await context.route('**/*', async (route) => {
    const requestUrl = route.request().url();
    if (requestUrl.startsWith('data:') || requestUrl.startsWith('blob:') || requestUrl === 'about:blank') return route.continue();
    try {
      await assertPublicHttpUrl(requestUrl);
      await route.continue();
    } catch {
      await route.abort('blockedbyclient');
    }
  });
}

function detectAssetExtension(buffer: Buffer, contentType: string) {
  const type = contentType.toLowerCase();
  if (type.includes('image/png') || buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return '.png';
  if (type.includes('image/jpeg') || (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) return '.jpg';
  if (type.includes('image/webp') || (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP')) return '.webp';
  if (type.includes('image/gif') || buffer.toString('ascii', 0, 3) === 'GIF') return '.gif';
  if (type.includes('image/avif') || buffer.toString('ascii', 4, 12).includes('ftypavif')) return '.avif';
  if (type.includes('image/svg') || buffer.subarray(0, 512).toString('utf8').includes('<svg')) return '.svg';
  return null;
}

async function downloadAsset(assetUrl: string, destinationBase: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    let current = (await assertPublicHttpUrl(assetUrl)).href;
    let response: Response | null = null;
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      response = await fetch(current, { redirect: 'manual', signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0 WebReferenceCollector/1.0' } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) return null;
        current = (await assertPublicHttpUrl(new URL(location, current).href)).href;
        continue;
      }
      break;
    }
    if (!response || !response.ok || !response.body) return null;
    const length = Number(response.headers.get('content-length') || '0');
    if (length > MAX_ASSET_BYTES) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_ASSET_BYTES) return null;
    const ext = detectAssetExtension(buffer, response.headers.get('content-type') || '');
    if (!ext) return null;
    const destination = `${destinationBase}${ext}`;
    await ensureDir(path.dirname(destination));
    await fs.writeFile(destination, buffer);
    return destination;
  } finally {
    clearTimeout(timer);
  }
}


async function captureViewport(page: Page, width: number, height: number, file: string) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(350);
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled', caret: 'hide' });
}

export async function analyzeSite(rawUrl: string, options: AnalyzeOptions, storageRoot: string, publicBase = '') {
  const source = await assertPublicHttpUrl(rawUrl);
  const jobId = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const jobRoot = path.join(storageRoot, jobId);
  await ensureDir(jobRoot);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: true,
    ignoreHTTPSErrors: false,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36 WebReferenceCollector/1.0',
  });
  await safeRouteContext(context);
  const page = await context.newPage();

  try {
    await page.goto(source.href, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
    await page.waitForLoadState('networkidle', { timeout: 7_000 }).catch(() => undefined);
    await page.evaluate(() => window.scrollTo(0, 0));

    const finalUrl = page.url();
    await assertPublicHttpUrl(finalUrl);
    const title = await page.title();
    const host = new URL(finalUrl).hostname;
    const createdAt = new Date().toISOString();

    const metadata = await page.evaluate(() => {
      const getMeta = (key: string) => document.querySelector(`meta[name="${key}"], meta[property="${key}"]`)?.getAttribute('content') || '';
      return {
        lang: document.documentElement.lang || '',
        description: getMeta('description'),
        ogTitle: getMeta('og:title'),
        ogDescription: getMeta('og:description'),
        ogImage: getMeta('og:image'),
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
      };
    });

    await writeJson(path.join(jobRoot, '00_summary', 'metadata.json'), { sourceUrl: rawUrl, finalUrl, title, host, createdAt, ...metadata });

    const screenshots: { label: string; rel: string }[] = [];
    if (options.fullPage !== false) {
      const rel = path.join('01_screenshots', 'full-page', 'desktop-1440.png');
      await ensureDir(path.dirname(path.join(jobRoot, rel)));
      await captureViewport(page, 1440, 900, path.join(jobRoot, rel));
      screenshots.push({ label: 'Desktop 1440', rel });
    }
    if (options.responsive) {
      for (const [label, width, height] of [['Tablet 768', 768, 1024], ['Mobile 375', 375, 812]] as const) {
        const rel = path.join('01_screenshots', 'full-page', `${width === 768 ? 'tablet' : 'mobile'}-${width}.png`);
        await ensureDir(path.dirname(path.join(jobRoot, rel)));
        await captureViewport(page, width, height, path.join(jobRoot, rel));
        screenshots.push({ label, rel });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    const pageData = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).map((a) => ({ text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 240), href: a.href })).filter((x) => x.href);
      const imageUrls = new Set<string>();
      document.querySelectorAll<HTMLImageElement>('img').forEach((img) => { if (img.currentSrc || img.src) imageUrls.add(img.currentSrc || img.src); });
      document.querySelectorAll<HTMLElement>('*').forEach((el) => {
        const bg = getComputedStyle(el).backgroundImage;
        const matches = bg.match(/url\(["']?(.*?)["']?\)/g) || [];
        matches.forEach((chunk) => {
          const match = chunk.match(/url\(["']?(.*?)["']?\)/);
          if (match?.[1]) {
            try { imageUrls.add(new URL(match[1], location.href).href); } catch {}
          }
        });
      });
      const svgs = Array.from(document.querySelectorAll('svg')).slice(0, 120).map((svg, i) => ({ index: i + 1, html: svg.outerHTML }));
      const text = Array.from(document.querySelectorAll('h1,h2,h3,h4,p,li,blockquote')).map((el) => ({ tag: el.tagName.toLowerCase(), text: (el.textContent || '').trim() })).filter((x) => x.text).slice(0, 800);
      const colors = new Map<string, number>();
      const typography = new Map<string, number>();
      Array.from(document.querySelectorAll<HTMLElement>('body *')).slice(0, 2500).forEach((el) => {
        const s = getComputedStyle(el);
        if (s.color) colors.set(s.color, (colors.get(s.color) || 0) + 1);
        if (s.backgroundColor && s.backgroundColor !== 'rgba(0, 0, 0, 0)') colors.set(s.backgroundColor, (colors.get(s.backgroundColor) || 0) + 1);
        if ((el.textContent || '').trim()) {
          const key = `${s.fontFamily}|${s.fontSize}|${s.fontWeight}|${s.lineHeight}`;
          typography.set(key, (typography.get(key) || 0) + 1);
        }
      });
      return {
        links,
        images: Array.from(imageUrls),
        svgs,
        text,
        colors: Array.from(colors.entries()).sort((a,b) => b[1]-a[1]).slice(0, 40).map(([value,count]) => ({ value, count })),
        typography: Array.from(typography.entries()).sort((a,b) => b[1]-a[1]).slice(0, 40).map(([value,count]) => {
          const [family,size,weight,lineHeight] = value.split('|');
          return { family,size,weight,lineHeight,count };
        }),
      };
    });

    if (options.links !== false) await writeJson(path.join(jobRoot, '05_data', 'links.json'), pageData.links);
    if (options.text !== false) await writeJson(path.join(jobRoot, '05_data', 'text.json'), pageData.text);
    if (options.styles !== false) {
      await writeJson(path.join(jobRoot, '05_data', 'colors.json'), pageData.colors);
      await writeJson(path.join(jobRoot, '05_data', 'typography.json'), pageData.typography);
    }

    if (options.html !== false) {
      const html = await page.content();
      await ensureDir(path.join(jobRoot, '03_html'));
      await fs.writeFile(path.join(jobRoot, '03_html', 'original.html'), html, 'utf8');
      const cleanHtml = await page.evaluate(() => {
        const clone = document.documentElement.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('script,noscript').forEach((node) => node.remove());
        return '<!doctype html>\n' + clone.outerHTML;
      });
      await fs.writeFile(path.join(jobRoot, '03_html', 'cleaned.html'), cleanHtml, 'utf8');
    }

    const sections: Array<{ id: string; label: string; selector: string; relScreenshot?: string; relHtml?: string; relStyles?: string }> = [];
    if (options.sections !== false) {
      const candidates = await page.evaluate((limit) => {
        const seen = new Set<Element>();
        const ordered: Element[] = [];
        const selectors = ['header', 'nav', 'main > section', 'main > article', 'section', '[role="banner"]', '[role="main"]', '[role="contentinfo"]', 'footer'];
        for (const selector of selectors) {
          for (const el of Array.from(document.querySelectorAll(selector))) {
            if (seen.has(el)) continue;
            const rect = (el as HTMLElement).getBoundingClientRect();
            if (rect.width < 240 || rect.height < 90) continue;
            seen.add(el); ordered.push(el);
            if (ordered.length >= limit) break;
          }
          if (ordered.length >= limit) break;
        }
        return ordered.map((el, index) => {
          const tag = el.tagName.toLowerCase();
          const cls = Array.from(el.classList).slice(0, 3).join('.');
          const id = el.id ? `#${el.id}` : '';
          const label = el.getAttribute('aria-label') || el.querySelector('h1,h2,h3')?.textContent?.trim() || `${tag}${id}${cls ? '.' + cls : ''}` || `section-${index+1}`;
          const selector = el.id ? `#${CSS.escape(el.id)}` : `[data-wrc-section="${index}"]`;
          if (!el.id) el.setAttribute('data-wrc-section', String(index));
          return { index, label: label.slice(0, 90), selector };
        });
      }, MAX_SECTIONS);

      for (const candidate of candidates) {
        const locator = page.locator(candidate.selector).first();
        if (!(await locator.count())) continue;
        const box = await locator.boundingBox();
        if (!box || box.width < 200 || box.height < 70 || box.height > 7000) continue;
        const id = `${String(candidate.index + 1).padStart(2, '0')}-${safeName(candidate.label, 'section')}`;
        const folder = path.join('02_elements', id);
        const shotRel = path.join(folder, 'screenshot.png');
        await ensureDir(path.dirname(path.join(jobRoot, shotRel)));
        await locator.screenshot({ path: path.join(jobRoot, shotRel), animations: 'disabled' }).catch(() => undefined);
        let htmlRel: string | undefined;
        let stylesRel: string | undefined;
        if (options.html !== false) {
          htmlRel = path.join(folder, 'element.html');
          const html = await locator.evaluate((el) => el.outerHTML);
          await fs.writeFile(path.join(jobRoot, htmlRel), html, 'utf8');
        }
        if (options.styles !== false) {
          stylesRel = path.join(folder, 'styles.json');
          const styles = await locator.evaluate((el) => {
            const s = getComputedStyle(el);
            const r = (el as HTMLElement).getBoundingClientRect();
            return {
              rect: { x: r.x, y: r.y, width: r.width, height: r.height },
              display: s.display, position: s.position, color: s.color, background: s.background,
              fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight,
              padding: s.padding, margin: s.margin, border: s.border, borderRadius: s.borderRadius,
            };
          });
          await writeJson(path.join(jobRoot, stylesRel), styles);
        }
        sections.push({ id, label: candidate.label, selector: candidate.selector, relScreenshot: shotRel, relHtml: htmlRel, relStyles: stylesRel });
      }
      await writeJson(path.join(jobRoot, '05_data', 'elements.json'), sections);
    }

    const assets: { label: string; rel: string; kind: string }[] = [];
    if (options.images !== false) {
      const urls = pageData.images.filter((u) => /^https?:/i.test(u)).slice(0, MAX_ASSETS);
      let index = 0;
      for (const assetUrl of urls) {
        index += 1;
        try {
          const parsed = new URL(assetUrl);
          const originalBase = path.basename(parsed.pathname).replace(/\.[a-zA-Z0-9]{2,5}$/, '') || 'image';
          const relBase = path.join('04_assets', 'images', `${String(index).padStart(3, '0')}-${safeName(originalBase)}`);
          const saved = await downloadAsset(assetUrl, path.join(jobRoot, relBase));
          if (saved) {
            const rel = path.relative(jobRoot, saved);
            assets.push({ label: path.basename(rel), rel, kind: 'image' });
          }
        } catch {}
      }
      await writeJson(path.join(jobRoot, '05_data', 'images.json'), pageData.images);
    }

    if (options.svg !== false) {
      for (const item of pageData.svgs.slice(0, 60)) {
        const rel = path.join('04_assets', 'svg', `svg-${String(item.index).padStart(3, '0')}.svg`);
        await ensureDir(path.dirname(path.join(jobRoot, rel)));
        await fs.writeFile(path.join(jobRoot, rel), item.html, 'utf8');
        assets.push({ label: path.basename(rel), rel, kind: 'svg' });
      }
    }

    const report = {
      sourceUrl: rawUrl,
      finalUrl,
      title,
      host,
      createdAt,
      counts: { sections: sections.length, images: pageData.images.length, links: pageData.links.length, svg: pageData.svgs.length },
      screenshots: screenshots.map((x) => ({ label: x.label, file: x.rel })),
      sections: sections.map((x) => ({ id: x.id, label: x.label, selector: x.selector, screenshot: x.relScreenshot, html: x.relHtml, styles: x.relStyles })),
      assets: assets.map((x) => ({ label: x.label, file: x.rel, kind: x.kind })),
      notes: [
        '이 결과는 공개 페이지의 시각적 참고와 구조 정리를 위한 자료입니다.',
        '수집 가능 여부와 게시/재사용 권리는 별개이며, 실제 게시 전 해당 콘텐츠의 권리와 이용 조건을 확인하세요.'
      ]
    };
    await writeJson(path.join(jobRoot, '00_summary', 'report.json'), report);

    const zipPath = path.join(storageRoot, `${jobId}.zip`);
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = archiver('zip', { zlib: { level: 8 } });
      output.on('close', () => resolve());
      archive.on('error', reject);
      archive.pipe(output);
      archive.directory(jobRoot, safeName(host));
      archive.finalize();
    });

    const prefix = publicBase.replace(/\/$/, '');
    return {
      jobId,
      sourceUrl: finalUrl,
      title,
      host,
      createdAt,
      screenshots: screenshots.map((x) => ({ label: x.label, url: `${prefix}${fileUrl(jobId, x.rel)}` })),
      sections: sections.map((x) => ({
        id: x.id,
        label: x.label,
        selector: x.selector,
        screenshotUrl: x.relScreenshot ? `${prefix}${fileUrl(jobId, x.relScreenshot)}` : undefined,
        htmlUrl: x.relHtml ? `${prefix}${fileUrl(jobId, x.relHtml)}` : undefined,
        stylesUrl: x.relStyles ? `${prefix}${fileUrl(jobId, x.relStyles)}` : undefined,
      })),
      assets: assets.slice(0, 120).map((x) => ({ label: x.label, kind: x.kind, url: `${prefix}${fileUrl(jobId, x.rel)}` })),
      counts: report.counts,
      zipUrl: `${prefix}/api/results/${jobId}/download`,
      reportUrl: `${prefix}${fileUrl(jobId, path.join('00_summary', 'report.json'))}`,
    };
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}
