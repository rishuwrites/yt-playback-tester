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

async function dismissConsent(page) {
  for (const name of [/accept all/i, /reject all/i, /i agree/i]) {
    try {
      const btn = page.getByRole('button', { name }).first();
      if (await btn.isVisible({ timeout: 2000 })) {
        await btn.click();
        return;
      }
    } catch {}
  }
}

async function getLatestVideos(page) {
  await page.goto(`${CHANNEL_URL}/videos`, { waitUntil: 'domcontentloaded' });
  await dismissConsent(page);

  const sel = 'a[href*="/watch?v="]';
  await page.waitForSelector(sel, { timeout: 30000 });

  const links = await page.$$eval(sel, (as) =>
    as.map((a) => ({
      title: (a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '').trim(),
      href: a.href,
    }))
  );

  // De-duplicate by video id (each video has several links: thumbnail + title)
  const seen = new Set();
  const out = [];
  for (const l of links) {
    let id = null;
    try {
      id = new URL(l.href).searchParams.get('v');
    } catch {}
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ title: l.title || id, href: `https://www.youtube.com/watch?v=${id}` });
    if (out.length >= MAX_VIDEOS) break;
  }
  return out;
}

async function watchVideo(page, video, idx) {
  const result = { title: video.title, url: video.href, ok: false, watched: 0, error: null };
  try {
    await page.goto(video.href, { waitUntil: 'domcontentloaded' });
    await dismissConsent(page);
    await page.waitForSelector('video', { timeout: 30000 });

    // Muted autoplay is allowed by browsers
    await page.evaluate(async () => {
      const v = document.querySelector('video');
      v.muted = true;
      try { await v.play(); } catch (e) {}
    });

    const duration = await page.evaluate(() => document.querySelector('video').duration || 0);
    const target = Math.min(WATCH_SECONDS, duration || WATCH_SECONDS);
    const start = Date.now();

    while ((Date.now() - start) / 1000 < target + 15) {
      await sleep(5000);
      const s = await page.evaluate(() => {
        const v = document.querySelector('video');
        return { t: v.currentTime, paused: v.paused, ended: v.ended };
      });
      result.watched = Math.round(s.t);
      console.log(`[${idx}] ${video.title.slice(0, 50)} -> ${s.t.toFixed(1)}s paused=${s.paused}`);
      if (s.paused && !s.ended) {
        await page.evaluate(() => document.querySelector('video').play().catch(() => {}));
      }
      if (s.t >= target || s.ended) break;
    }

    result.ok = result.watched >= Math.min(target, 10);
    fs.mkdirSync('shots', { recursive: true });
    await page.screenshot({ path: `shots/video-${idx}.png` });
  } catch (e) {
    result.error = e.message;
    console.error(`Video ${idx} failed:`, e.message);
    fs.mkdirSync('shots', { recursive: true });
    await page.screenshot({ path: `shots/video-${idx}-error.png` }).catch(() => {});
  }
  return result;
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
  const page = await context.newPage();

  const report = { channel: CHANNEL_URL, startedAt: new Date().toISOString(), videos: [] };

  try {
    const videos = await getLatestVideos(page);
    console.log(`Found ${videos.length} videos`);
    for (let i = 0; i < videos.length; i++) {
      report.videos.push(await watchVideo(page, videos[i], i + 1));
    }
  } catch (e) {
    report.error = e.message;
    console.error('Fatal:', e.message);
    fs.mkdirSync('shots', { recursive: true });
    await page.screenshot({ path: 'shots/error.png' }).catch(() => {});
  }

  report.finishedAt = new Date().toISOString();
  fs.writeFileSync('report.json', JSON.stringify(report, null, 2));
  await browser.close();

  const failed = report.error || report.videos.some((v) => !v.ok);
  process.exit(failed ? 1 : 0);
})();
