#!/usr/bin/env node
/**
 * DesiDime Hot Deal Monitor
 * Polls desidime.com/new every 15 min, sends Telegram alert for deals >= threshold
 *
 * Usage:
 *   TELEGRAM_BOT_TOKEN="x" TELEGRAM_CHAT_ID="y" node desidime-monitor.js
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const POLL_INTERVAL_MS = 15 * 60 * 1000;  // 15 min
const rawThreshold = process.env.HOTNESS_THRESHOLD;
const HOTNESS_THRESHOLD = rawThreshold ? parseInt(rawThreshold, 10) || 0 : 500;
const SEEN_FILE = process.env.SEEN_FILE || '/tmp/.desidime-seen.json';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

// ─── STATE ────────────────────────────────────────────────────────────────────
let seenDeals = new Set();

function loadSeen() {
  try {
    if (fs.existsSync(SEEN_FILE)) {
      const data = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'));
      seenDeals = new Set(data);
      console.log(`[init] Loaded ${seenDeals.size} previously seen deals`);
    }
  } catch (e) {
    console.error('[warn] seen file error:', e.message);
  }
}

function saveSeen() {
  try {
    fs.writeFileSync(SEEN_FILE, JSON.stringify([...seenDeals]), 'utf8');
  } catch (e) {
    console.error('[warn] save seen error:', e.message);
  }
}

// ─── HTTP ─────────────────────────────────────────────────────────────────────

function fetchUrl(url) {
  // Cache buster forces full SSR HTML (not Turbolinks JS partial)
  const sep = url.includes('?') ? '&' : '?';
  const fullUrl = url + sep + '_t=' + Date.now();
  return new Promise((resolve, reject) => {
    https.get(fullUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
        'Accept': 'text/html',
      }
    }, (res) => {
      res.setEncoding('utf8');
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(data);
        else reject(new Error(`HTTP ${res.statusCode}`));
      });
    }).on('error', reject);
  });
}

function sendTelegram(message) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log('[tg] ❌ Not configured — set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID');
    console.log('[tg] Preview:', message.slice(0, 120).replace(/\n/g, ' | '));
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: message,
      parse_mode: 'HTML',
      disable_web_page_preview: false,
    });
    const bodyBytes = Buffer.byteLength(body);
    const url = new URL(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`);
    const req = https.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': bodyBytes },
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        if (res.statusCode === 200) {
          console.log(`[tg] ✅ Sent (${bodyBytes}B)`);
          resolve();
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${d.slice(0, 200)}`));
        }
      });
    });
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Telegram timeout')); });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ─── PARSE ────────────────────────────────────────────────────────────────────

// HTML entity decoder (must be before parseDeals — referenced inside)
const he = {
  decode: s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
                  .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
                  .replace(/&#8377;/g, '₹'),
};

/**
 * Parse deals from DesiDime HTML.
 * Returns [{ temp, title, price, url, dealId }]
 */
function parseDeals(html) {
  const deals = [];
  const tempRegex = />(\d+)°<\/span>/g;
  let m;

  while ((m = tempRegex.exec(html)) !== null) {
    const temp = parseInt(m[1], 10);
    const pos = m.index;

    // Look ahead up to 800 chars for title + price
    const ahead = html.slice(pos, pos + 800);

    // Title
    let title = '';
    const titleMatch = ahead.match(/<span\s+class="font-medium">([^<]+)</);
    if (titleMatch) {
      // Carousel format: title inside font-medium span
      title = he.decode(titleMatch[1].trim());
    } else {
      // Sidebar format: plain text after </span> closing the temperature span
      const spanEnd = ahead.indexOf('</span>');
      if (spanEnd !== -1) {
        const afterSpan = ahead.slice(spanEnd + 7); // skip '</span>'
        const textEnd = afterSpan.search(/<|$/);
        title = he.decode(afterSpan.slice(0, textEnd).trim());
      }
    }

    // Price
    const priceMatch = ahead.match(/₹\s*([\d,]+)/);
    const price = priceMatch ? '₹' + priceMatch[1] : '';

    // Find wrapping <a href="/deals/..."> — use lastIndexOf for correctness
    // (CDN image URLs between <a> and temp span can exceed 800 chars)
    const htmlBefore = html.slice(0, pos);
    const hrefPos = htmlBefore.lastIndexOf('href="/deals/');
    const url = hrefPos !== -1
      ? html.slice(hrefPos + 6, html.indexOf('"', hrefPos + 6))
      : '';

    // Deal ID from URL (last numeric segment, strip query string first)
    const cleanUrl = url.split('?')[0];
    const idMatch = cleanUrl.match(/(\d+)$/);
    const dealId = idMatch ? idMatch[1] : url;

    if (title && url) {
      deals.push({ temp, title, price, url, dealId });
    }
  }

  // Deduplicate by dealId (carousel + main feed often list same deals)
  const seen = new Set();
  return deals.filter(d => {
    if (seen.has(d.dealId)) return false;
    seen.add(d.dealId);
    return true;
  });
}

// ─── POLL ─────────────────────────────────────────────────────────────────────

async function poll() {
  try {
    console.log(`[poll ${new Date().toLocaleTimeString()}] Fetching...`);
    const html = await fetchUrl('https://www.desidime.com/new');
    const allDeals = parseDeals(html);

    const hotDeals = allDeals
      .filter(d => d.temp >= HOTNESS_THRESHOLD)
      .sort((a, b) => b.temp - a.temp);

    console.log(`[poll] ${allDeals.length} deals, ${hotDeals.length} >= ${HOTNESS_THRESHOLD}°`);

    const newHot = hotDeals.filter(d => !seenDeals.has(d.dealId));

    if (newHot.length === 0) {
      console.log('[poll] No new hot deals');
    } else {
      console.log(`[poll] ${newHot.length} NEW hot deal(s)!`);

      const lines = ['🔥 <b>DesiDime Hot Deals</b>', ''];
      for (const deal of newHot.slice(0, 10)) {
        const fire = deal.temp >= 400 ? '🔥' : deal.temp >= 250 ? '💥' : '🔥';
        const dealUrl = `https://www.desidime.com${deal.url}`;
        lines.push(
          `${fire} <b>${deal.temp}°</b> ${htmlEscape(deal.title)}`,
          `   ${deal.price}  •  <a href="${dealUrl}">View Deal</a>`
        );
        seenDeals.add(deal.dealId);
      }
      if (newHot.length > 10) {
        lines.push(`   ... and ${newHot.length - 10} more`);
      }

      const msg = lines.join('\n');
      await sendTelegram(msg);
    }

    // Mark all processed
    hotDeals.forEach(d => seenDeals.add(d.dealId));
    saveSeen();

  } catch (e) {
    console.error('[poll] Error:', e.message);
  }
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function htmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ─── HTTP SERVER ──────────────────────────────────────────────────────────────
// Minimal HTTP server so Belmo treats this as an API service (Starter plan).
// The polling loop runs in the background; the HTTP endpoint returns status.

function startServer() {
  const http = require('http');
  const server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        seenDeals: seenDeals.size,
        threshold: HOTNESS_THRESHOLD,
        intervalMin: POLL_INTERVAL_MS / 60000,
        telegram: !!TELEGRAM_BOT_TOKEN,
      }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  const port = process.env.PORT || 8080;
  server.listen(port, () => {
    console.log(`[http] Listening on port ${port}`);
  });
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────

console.log('══════════════════════════════════════════');
console.log('  DesiDime Hot Deal Monitor');
console.log(`  Threshold: ${HOTNESS_THRESHOLD}°`);
console.log(`  Interval:  ${POLL_INTERVAL_MS / 60000} min`);
console.log(`  Telegram:  ${TELEGRAM_BOT_TOKEN ? '✅ Configured' : '❌ Not set'}`);
console.log('══════════════════════════════════════════');

loadSeen();
startServer();
poll();
setInterval(poll, POLL_INTERVAL_MS);
