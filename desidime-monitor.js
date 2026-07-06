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
const cheerio = require('cheerio');

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const POLL_INTERVAL_MS = 60 * 1000;  // 1 min
const rawThreshold = process.env.HOTNESS_THRESHOLD;
const HOTNESS_THRESHOLD = rawThreshold ? parseInt(rawThreshold, 10) || 0 : 500;
const SWIGGY_TEMP_FLOOR = 10;       // Swiggy deals above this temp always shown
const SEEN_FILE = process.env.SEEN_FILE || '/tmp/.desidime-seen.json';

const isSwiggy = d => /\bswiggy\b/i.test(d.title);

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

// ─── STATE ────────────────────────────────────────────────────────────────────
let seenDeals = new Set();
let seenDirty = false;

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
  if (!seenDirty) return;
  try {
    fs.writeFileSync(SEEN_FILE, JSON.stringify([...seenDeals]), 'utf8');
    seenDirty = false;
  } catch (e) {
    console.error('[warn] save seen error:', e.message);
  }
}

// ─── HTTP ─────────────────────────────────────────────────────────────────────

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
        'Accept': 'text/html',
      }
    }, (res) => {
      res.setEncoding('utf8');
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(data);
        } else if (res.statusCode === 429 || res.statusCode === 503) {
          reject(new Error(`HTTP ${res.statusCode} (rate limited)`));
        } else {
          reject(new Error(`HTTP ${res.statusCode}`));
        }
      });
    });
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('DesiDime timeout')); });
    req.on('error', reject);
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

/**
 * Parse deals from DesiDime HTML using Cheerio.
 * Returns [{ temp, title, price, url, dealId }]
 */
function parseDeals(html) {
  const deals = [];
  const $ = cheerio.load(html);
  $('article.deal-card').each((i, article) => {
    const $a = $(article);

    // Temperature — skip "New" deals without numeric value
    const tempText = $a.find('[class*="hotness_value_"]').text().trim();
    const tempMatch = tempText.match(/(\d+)/);
    if (!tempMatch) return;
    const temp = parseInt(tempMatch[1], 10);

    // Title + URL from custom-card-title anchor
    const $titleLink = $a.find('.custom-card-title a');
    const title = $titleLink.text().trim();
    const url = $titleLink.attr('href') || '';
    if (!title || !url) return;

    // Price
    const priceMatch = $a.text().match(/₹\s*([\d,]+)/);
    const price = priceMatch ? '₹' + priceMatch[1] : '';

    // Deal ID (article attr, fallback to URL trailing digits)
    const dealId = $a.attr('data-gtm-deal-id') || (url.match(/(\d+)$/) || [])[1] || url;

    deals.push({ temp, title, price, url, dealId });
  });
  return deals;
}

// ─── POLL ─────────────────────────────────────────────────────────────────────

async function poll() {
  try {
    console.log(`[poll ${new Date().toLocaleTimeString()}] Fetching...`);
    const html = await fetchUrl('https://www.desidime.com/new');

    const allDeals = parseDeals(html);

    const hotDeals = allDeals
      .filter(d => d.temp >= HOTNESS_THRESHOLD || (isSwiggy(d) && d.temp > SWIGGY_TEMP_FLOOR))
      .sort((a, b) => {
        // Swiggy deals to bottom, rest sorted by temp descending
        const aS = isSwiggy(a);
        const bS = isSwiggy(b);
        if (aS !== bS) return aS ? 1 : -1;
        return b.temp - a.temp;
      });

    const swiggyCount = hotDeals.filter(isSwiggy).length;
    console.log(`[poll] ${allDeals.length} deals, ${hotDeals.length} >= ${HOTNESS_THRESHOLD}° (${swiggyCount} Swiggy)`);

    const newHot = hotDeals.filter(d => !seenDeals.has(d.dealId));

    if (newHot.length === 0) {
      console.log('[poll] No new hot deals');
    } else {
      console.log(`[poll] ${newHot.length} NEW hot deal(s)!`);

      const lines = ['🔥 <b>DesiDime Hot Deals</b>', ''];
      for (const deal of newHot.slice(0, 10)) {
        const prefix = isSwiggy(deal) ? '🍝' : (deal.temp >= 400 ? '🔥' : '💥');
        const dealUrl = `https://www.desidime.com${deal.url}`;
        lines.push(
          `${prefix} <b>${deal.temp}°</b> ${htmlEscape(deal.title)}`,
          `   ${deal.price}  •  <a href="${dealUrl}">View Deal</a>`
        );
      }
      if (newHot.length > 10) {
        lines.push(`   ... and ${newHot.length - 10} more`);
      }

      const msg = lines.join('\n');
      await sendTelegram(msg);
    }

    // Mark all processed
    for (const d of hotDeals) {
      if (!seenDeals.has(d.dealId)) { seenDeals.add(d.dealId); seenDirty = true; }
    }
    saveSeen();

  } catch (e) {
    console.error(`[poll] Error: ${e.message}`);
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
console.log(`  Swiggy:    >${SWIGGY_TEMP_FLOOR}° 🍝`);
console.log(`  Telegram:  ${TELEGRAM_BOT_TOKEN ? '✅ Configured' : '❌ Not set'}`);
console.log('══════════════════════════════════════════');

loadSeen();
startServer();
async function run() { await poll(); setTimeout(run, POLL_INTERVAL_MS); }
run();
