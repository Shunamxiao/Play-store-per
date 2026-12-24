'use strict';

const axios = require('axios');
const { getDb } = require('./db');
const { GP_PREREG_REGIONS, buildCollectionUrl } = require('./regions');
const { PACKAGE_NAME_RE, buildGpDetailUrl, parseGamesHtml } = require('./parser');

const DEFAULT_REQUEST_DELAY_MS = Number.isFinite(Number(process.env.GP_PREREG_REQUEST_DELAY_MS))
  ? Math.max(0, Number(process.env.GP_PREREG_REQUEST_DELAY_MS))
  : 1500;
const DEFAULT_FETCH_TIMEOUT_MS = Number.isFinite(Number(process.env.GP_PREREG_FETCH_TIMEOUT_MS))
  ? Math.max(1000, Number(process.env.GP_PREREG_FETCH_TIMEOUT_MS))
  : 15000;
const MAX_RETRIES_PER_REGION = 1;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function randomUserAgent() {
  const versions = ['120.0.0.0', '121.0.0.0', '122.0.0.0', '123.0.0.0', '124.0.0.0'];
  const version = versions[Math.floor(Math.random() * versions.length)];
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
}

function nowLocalText() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

async function fetchRegionGames(region, options = {}) {
  const url = buildCollectionUrl(region);
  const timeout = Number(options.timeoutMs) || DEFAULT_FETCH_TIMEOUT_MS;
  const headers = {
    'User-Agent': randomUserAgent(),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': `${region.hl},${region.hl.split('-')[0]};q=0.9,en;q=0.7`,
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
  };

  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES_PER_REGION; attempt += 1) {
    try {
      const response = await axios.get(url, {
        timeout,
        headers,
        validateStatus: status => status >= 200 && status < 400,
      });
      const html = String(response.data || '');
      if (!html) return [];
      return parseGamesHtml(html).filter(game => PACKAGE_NAME_RE.test(game.package));
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES_PER_REGION) await sleep(2000);
    }
  }
  const message = lastError?.message || 'unknown error';
  console.warn(`[monitor] ${region.code} 抓取失败: ${message}`);
  return [];
}

function upsertGpPreregGame(db, regionCode, game, snapDate) {
  const pkg = game.package;
  const gpUrl = buildGpDetailUrl(pkg);
  const now = nowLocalText();

  db.prepare(`
    INSERT INTO gp_prereg_daily_snapshot (snap_date, region, package_name, title, rank_in_region, raw_json)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(snap_date, region, package_name) DO UPDATE SET
      title = excluded.title,
      rank_in_region = excluded.rank_in_region,
      raw_json = excluded.raw_json
  `).run(snapDate, regionCode, pkg, game.title || null, game.rank || null, JSON.stringify(game));

  const existing = db.prepare('SELECT * FROM gp_prereg_games WHERE package_name = ?').get(pkg);
  if (!existing) {
    db.prepare(`
      INSERT INTO gp_prereg_games (
        package_name, title, icon_url, developer, gp_url,
        regions_json, first_seen_at, last_seen_at,
        is_new, new_since, raw_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(
      pkg,
      game.title || pkg,
      game.icon || null,
      game.developer || null,
      gpUrl,
      JSON.stringify([regionCode]),
      now,
      now,
      now,
      JSON.stringify(game),
      now,
      now,
    );
    return { isNew: true };
  }

  let regions = [];
  try { regions = JSON.parse(existing.regions_json || '[]') || []; } catch { regions = []; }
  if (!regions.includes(regionCode)) regions.push(regionCode);

  db.prepare(`
    UPDATE gp_prereg_games SET
      title = ?,
      icon_url = ?,
      developer = ?,
      regions_json = ?,
      last_seen_at = ?,
      raw_json = ?,
      updated_at = ?
    WHERE package_name = ?
  `).run(
    existing.title || game.title || pkg,
    existing.icon_url || game.icon || null,
    existing.developer || game.developer || null,
    JSON.stringify(regions),
    now,
    JSON.stringify(game),
    now,
    pkg,
  );
  return { isNew: false };
}

function writeRunMeta(db, summary) {
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO system_config (config_group, config_key, config_value, description, updated_at)
    VALUES ('gp_prereg_monitor', ?, ?, ?, datetime('now','localtime'))
    ON CONFLICT(config_group, config_key) DO UPDATE SET
      config_value = excluded.config_value,
      updated_at = excluded.updated_at
  `);
  stmt.run('last_run_at', nowIso, 'Google Play 预注册监控最近一次运行时间');
  stmt.run('last_run_summary', JSON.stringify(summary), 'Google Play 预注册监控最近一次运行摘要');
}

async function runMonitor(options = {}) {
  const db = getDb();
  const requestedRegions = Array.isArray(options.regions) && options.regions.length
    ? GP_PREREG_REGIONS.filter(region => options.regions.includes(region.code))
    : GP_PREREG_REGIONS;
  const regions = requestedRegions.length ? requestedRegions : GP_PREREG_REGIONS;
  const delayMs = Number.isFinite(Number(options.delayMs))
    ? Math.max(0, Math.min(30000, Number(options.delayMs)))
    : DEFAULT_REQUEST_DELAY_MS;
  const snapDate = new Date().toISOString().slice(0, 10);

  let totalParsed = 0;
  let totalNew = 0;
  let totalRegionsOk = 0;
  const regionSummaries = [];

  for (let i = 0; i < regions.length; i += 1) {
    const region = regions[i];
    const games = await fetchRegionGames(region, options);
    totalParsed += games.length;
    if (games.length > 0) totalRegionsOk += 1;

    let newCount = 0;
    for (const game of games) {
      try {
        const { isNew } = upsertGpPreregGame(db, region.code, game, snapDate);
        if (isNew) newCount += 1;
      } catch (err) {
        console.warn(`[monitor] ${region.code} 写入失败 ${game.package}: ${err.message}`);
      }
    }
    totalNew += newCount;
    regionSummaries.push({ region: region.code, parsed: games.length, new: newCount });
    console.log(`[monitor] ${region.code}: 解析 ${games.length}，新增 ${newCount}`);
    if (i < regions.length - 1 && delayMs > 0) await sleep(delayMs);
  }

  const summary = {
    snapDate,
    totalParsed,
    totalNew,
    totalRegionsOk,
    regions: regionSummaries,
    finishedAt: new Date().toISOString(),
  };
  writeRunMeta(db, summary);
  return summary;
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const options = {};
  for (const arg of argv) {
    if (arg.startsWith('--region=')) {
      options.regions = arg.split('=')[1].split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
    } else if (arg.startsWith('--delay=')) {
      options.delayMs = Number(arg.split('=')[1]);
    } else if (arg.startsWith('--timeout=')) {
      options.timeoutMs = Number(arg.split('=')[1]);
    }
  }
  return options;
}

if (require.main === module) {
  const options = parseCliArgs();
  runMonitor(options)
    .then((summary) => {
      console.log(`[monitor] 完成: 解析 ${summary.totalParsed}，新增 ${summary.totalNew}，成功地区 ${summary.totalRegionsOk}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[monitor] 失败:', err);
      process.exit(1);
    });
}

module.exports = {
  fetchRegionGames,
  upsertGpPreregGame,
  runMonitor,
  parseCliArgs,
};
