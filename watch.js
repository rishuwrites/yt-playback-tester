const { chromium } = require('playwright');
const fs = require('fs');

const CHANNEL_URL = (process.env.CHANNEL_URL || '').replace(/\/+$/, '');
const MAX_VIDEOS = parseInt(process.env.MAX_VIDEOS || '3', 10);
const WATCH_SECONDS = parseInt(process.env.WATCH_SECONDS || '60', 10);

if (!CHANNEL_URL) {
  console.error('CHANNEL_URL missing');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const withTimeout = (p, ms, label) =>
  Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms / 1000}s`)), ms)),
  ]);

const report = { channel: CHANNEL_URL, startedAt: new Date().toISOString(), videos: [] };

function saveReport() {
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync('report.json', JSON.stringify(report, null, 2));
}

// Global watchdog: always finish, even if something hangs
const GLOBAL_LIMIT_MS = (MAX_VIDEOS * (WATCH_SECONDS + 120) + 120) * 1000;
setTimeout(() => {
  console.error('GLOBAL WATCHDOG: time limit reached, exiting');
  report.error = report.error || 'global watchdog timeout';
  saveReport();
  process.exit(2);
}, GLOBAL_LIMIT_MS).unref();

async function dismissConsent(page) {
  for (const name of [/accept all/i, /reject all/i, /i agree/i]) {
    try {
      const btn = page.getByRole('button', { name }).first();
      if (await btn.isVisible({ timeout: 2000 })) {
        await btn.click({ timeout: 5000 });
        return;
      }
    } catch {}
  }
}

async function getLatestVideos(page) {
  await page.goto(`${CHANNEL_URL}/videos`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissConsent(page);

  const sel = 'a[href*="/watch?v="]';
  await page.waitForSelector(sel, { timeout: 30000 });

  const links = await page.$$eval(sel, (as) =>
    as.map((a) => ({
      title: (a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '').trim(),
      href: a.href,
    }))
  );

  const seen = new Set();
  const out = [];
  for (const l of links) {
    let id = null;
    try { id = new URL(l.href).searchParams.get('v'); } catch {}
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ title: l.title || id, href: `https://www.youtube.com/watch?v=${id}` });
    if (out.length >= MAX_VIDEOS) break;
  }
  return out;
}

async function watchVideo(page, video, idx, result) {
  console.log(`[${idx}] opening ${video.href}`);
  await page.goto(video.href, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissConsent(page);
  await page.waitForSelector('video', { timeout: 30000 });

  // Do NOT await play(): it can hang forever if the player stalls
  await withTimeout(
    page.evaluate(() => {
      const v = document.querySelector('video');
      v.muted = true;
      v.play().catch(() => {});
    }),
    10000,
    'start playback'
  );

  const start = Date.now();
  const maxMs = (WATCH_SECONDS + 30) * 1000;

  while (Date.now() - start < maxMs) {
    await sleep(5000);
    const s = await withTimeout(
      page.evaluate(() => {
        const v = document.querySelector('video');
        return {
          t: v.currentTime,
          d: v.duration || 0,
          paused: v.paused,
          ended: v.ended,
          ready: v.readyState,
        };
      }),
      10000,
      'read player state'
    );
    result.watched = Math.round(s.t);
    console.log(`[${idx}] t=${s.t.toFixed(1)}s dur=${Math.round(s.d)}s paused=${s.paused} ready=${s.ready}`);

    if (s.paused && !s.ended) {
      await page.evaluate(() => { document.querySelector('video').play().catch(() => {}); });
    }
    const target = Math.min(WATCH_SECONDS, s.d || WATCH_SECONDS);
    if (s.t >= target || s.ended) break;
  }

  result.ok = result.watched >= 10;
  fs.mkdirSync('shots', { recursive: true });
  await page.screenshot({ path: `shots/video-${idx}.png` });
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    locale: 'en-US',
  });
  context.setDefaultTimeout(30000);

  try {
    const listPage = await context.newPage();
    const videos = await getLatestVideos(listPage);
    await listPage.close();
    console.log(`Found ${videos.length} videos`);

    for (let i = 0; i < videos.length; i++) {
      const idx = i + 1;
      const result = { title: videos[i].title, url: videos[i].href, ok: false, watched: 0, error: null };
      report.videos.push(result);
      const page = await context.newPage();
      try {
        await withTimeout(watchVideo(page, videos[i], idx, result), (WATCH_SECONDS + 90) * 1000, `video ${idx}`);
      } catch (e) {
        result.error = e.message;
        console.error(`Video ${idx} failed:`, e.message);
        fs.mkdirSync('shots', { recursive: true });
        await page.screenshot({ path: `shots/video-${idx}-error.png`, timeout: 5000 }).catch(() => {});
      }
      await page.close().catch(() => {});
    }
  } catch (e) {
    report.error = e.message;
    console.error('Fatal:', e.message);
  }

  saveReport();
  await browser.close().catch(() => {});
  const failed = report.error || report.videos.some((v) => !v.ok);
  process.exit(failed ? 1 : 0);
})();
