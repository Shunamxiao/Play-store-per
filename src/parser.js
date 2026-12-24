'use strict';

const cheerio = require('cheerio');

const PACKAGE_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

function isNonEmptyStr(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function extractPackageIdFromHref(href) {
  if (!href) return null;
  const match = String(href).match(/[?&]id=([a-zA-Z0-9_.]+)/);
  if (!match) return null;
  const pkg = match[1];
  return PACKAGE_NAME_RE.test(pkg) ? pkg : null;
}

function buildGpDetailUrl(packageName) {
  return `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}`;
}

function toAbsIconUrl(value) {
  if (!value) return '';
  const text = String(value).trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith('//')) return `https:${text}`;
  return '';
}

function parseFromDom(html) {
  const $ = cheerio.load(html);
  const results = [];
  const seen = new Set();

  $('a[href*="/store/apps/details?id="]').each((idx, el) => {
    const $a = $(el);
    const pkg = extractPackageIdFromHref($a.attr('href') || '');
    if (!pkg || seen.has(pkg)) return;

    const $img = $a.find('img').first();
    const icon = toAbsIconUrl($img.attr('src') || $img.attr('data-src') || $img.attr('data-original') || '');

    let title = '';
    const $titleDiv = $a.find('div[title]').first();
    if ($titleDiv.length && isNonEmptyStr($titleDiv.attr('title'))) title = $titleDiv.attr('title').trim();
    if (!title) {
      const $title = $a.find('.Epkrse').first();
      if ($title.length && isNonEmptyStr($title.text())) title = $title.text().trim();
    }
    if (!title) {
      const ariaLabel = ($a.attr('aria-label') || '').trim();
      if (isNonEmptyStr(ariaLabel)) title = ariaLabel;
    }
    if (!title) {
      const text = $a.text().replace(/\s+/g, ' ').trim();
      if (isNonEmptyStr(text)) title = text;
    }

    seen.add(pkg);
    results.push({ package: pkg, title: title || pkg, icon, developer: '', rank: idx + 1 });
  });

  return results;
}

function extractInitDataArray(body) {
  const dataMatch = body.match(/['"]?data['"]?\s*:\s*\[/);
  if (!dataMatch) return null;
  const arrStart = dataMatch.index + dataMatch[0].length - 1;
  let depth = 0;
  let inStr = false;
  let strCh = '';
  for (let i = arrStart; i < body.length; i += 1) {
    const ch = body[i];
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === strCh) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = true; strCh = ch; continue; }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(body.slice(arrStart, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

function parseFromInitData(html) {
  const results = [];
  const seen = new Set();
  const text = String(html || '');
  const re = /AF_initDataCallback\s*\(\s*(\{[\s\S]*?\})\s*\)\s*[;,]/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const arr = extractInitDataArray(match[1]);
    if (!arr) continue;
    const stack = [arr];
    while (stack.length) {
      const node = stack.pop();
      if (!Array.isArray(node)) continue;
      if (isNonEmptyStr(node[0]) && PACKAGE_NAME_RE.test(node[0]) && node.length >= 4) {
        const pkg = node[0];
        if (!seen.has(pkg)) {
          let title = '';
          let icon = '';
          const inner = [node];
          while (inner.length) {
            const cur = inner.pop();
            if (Array.isArray(cur)) {
              for (const item of cur) inner.push(item);
            } else if (isNonEmptyStr(cur)) {
              if (!icon && /^https?:\/\//i.test(cur) && /\.(png|jpg|jpeg|webp|svg|gif)/i.test(cur)) icon = cur;
              else if (!title && cur.length > 0 && cur.length < 80 && !/^https?:/i.test(cur) && !PACKAGE_NAME_RE.test(cur)) title = cur;
            }
          }
          seen.add(pkg);
          results.push({ package: pkg, title: title || pkg, icon: toAbsIconUrl(icon), developer: '', rank: 0 });
        }
      } else {
        for (const item of node) stack.push(item);
      }
    }
  }
  return results;
}

function parseGamesHtml(html) {
  let games = parseFromDom(html);
  if (!games.length) games = parseFromInitData(html);
  return games.filter(game => PACKAGE_NAME_RE.test(game.package));
}

module.exports = {
  PACKAGE_NAME_RE,
  extractPackageIdFromHref,
  buildGpDetailUrl,
  toAbsIconUrl,
  parseFromDom,
  parseFromInitData,
  parseGamesHtml,
};
