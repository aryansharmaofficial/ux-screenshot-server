const express = require('express');
const { chromium } = require('playwright');

const app = express();
app.use(express.json({ limit: '10mb' }));

// CORS — allow all origins so your HTML file can call this
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Simple in-memory cache so the same URL isn't screenshotted twice
const cache = new Map();

app.get('/health', (req, res) => res.json({ ok: true }));

// POST /screenshot — takes a URL, returns a base64 screenshot
app.post('/screenshot', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'url is required' });

  // Return from cache if available
  if (cache.has(url)) {
    return res.json({ screenshot: cache.get(url), url, cached: true });
  }

  let browser;
  try {
    browser = await chromium.launch({
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    const page = await browser.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });

    // Set a realistic user agent so sites don't block us
    await page.setExtraHTTPHeaders({
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    });

    await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 25000
    });

    // Wait a bit for lazy-loaded content
    await page.waitForTimeout(2000);

    // Take full-page screenshot, cap at 10000px height to avoid huge images
    const screenshot = await page.screenshot({
      fullPage: true,
      clip: { x: 0, y: 0, width: 1440, height: 10000 },
      type: 'jpeg',
      quality: 80
    });

    const base64 = `data:image/jpeg;base64,${screenshot.toString('base64')}`;

    // Cache it
    cache.set(url, base64);
    // Clear cache entry after 30 minutes
    setTimeout(() => cache.delete(url), 30 * 60 * 1000);

    res.json({ screenshot: base64, url });

  } catch (err) {
    console.error('Screenshot error:', err.message);
    res.status(500).json({ error: err.message });
  } finally {
    if (browser) await browser.close();
  }
});

// POST /screenshots — batch: takes array of URLs, returns all screenshots
app.post('/screenshots', async (req, res) => {
  const { urls } = req.body;
  if (!urls || !Array.isArray(urls)) return res.status(400).json({ error: 'urls array required' });

  const results = {};
  let browser;

  try {
    browser = await chromium.launch({
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    for (const url of urls.slice(0, 5)) { // Max 5 per batch
      if (cache.has(url)) {
        results[url] = cache.get(url);
        continue;
      }
      try {
        const page = await browser.newPage();
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.setExtraHTTPHeaders({
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(1500);
        const screenshot = await page.screenshot({
          fullPage: true,
          clip: { x: 0, y: 0, width: 1440, height: 8000 },
          type: 'jpeg',
          quality: 75
        });
        const base64 = `data:image/jpeg;base64,${screenshot.toString('base64')}`;
        cache.set(url, base64);
        results[url] = base64;
        await page.close();
      } catch (e) {
        results[url] = null;
        console.error(`Failed ${url}:`, e.message);
      }
    }

  } finally {
    if (browser) await browser.close();
  }

  res.json({ screenshots: results });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Screenshot server running on port ${PORT}`));
