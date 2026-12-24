'use strict';

const path = require('path');
const express = require('express');
const { getDb } = require('./db');
const { GP_PREREG_REGIONS } = require('./regions');
const { runMonitor } = require('./monitor');

const app = express();
const port = Number(process.env.PORT) || 3100;
const host = process.env.HOST || '127.0.0.1';

const monitorState = {
  running: false,
  error: null,
  startedAt: null,
};

const REGION_MAP = Object.fromEntries(GP_PREREG_REGIONS.map(region => [region.code, region.label]));

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function buildFilters(query) {
  const where = [];
  const params = [];

  if (query.region && query.region !== 'all') {
    where.push('EXISTS (SELECT 1 FROM json_each(gp_prereg_games.regions_json) WHERE value = ?)');
    params.push(String(query.region).toUpperCase());
  }
  if (query.is_new === '1' || query.is_new === '0') {
    where.push('is_new = ?');
    params.push(Number(query.is_new));
  }
  if (query.search && String(query.search).trim()) {
    const search = `%${String(query.search).trim()}%`;
    where.push('(package_name LIKE ? OR title LIKE ?)');
    params.push(search, search);
  }
  return { where, params };
}

app.get('/api/gp-prereg/games', (req, res, next) => {
  try {
    const db = getDb();
    const { where, params } = buildFilters(req.query);
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 200);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const total = db.prepare(`SELECT COUNT(*) AS n FROM gp_prereg_games ${whereSql}`).get(...params).n;
    const rows = db.prepare(`
      SELECT package_name, title, icon_url, developer, gp_url, regions_json,
             first_seen_at, last_seen_at, is_new, new_since, updated_at
      FROM gp_prereg_games
      ${whereSql}
      ORDER BY is_new DESC, last_seen_at DESC, package_name ASC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    const items = rows.map((row) => {
      let regions = [];
      try { regions = JSON.parse(row.regions_json || '[]') || []; } catch { regions = []; }
      return {
        package_name: row.package_name,
        title: row.title,
        icon_url: row.icon_url,
        developer: row.developer,
        gp_url: row.gp_url,
        regions,
        region_labels: regions.map(code => ({ code, label: REGION_MAP[code] || code })),
        first_seen_at: row.first_seen_at,
        last_seen_at: row.last_seen_at,
        is_new: !!row.is_new,
        new_since: row.new_since,
        updated_at: row.updated_at,
      };
    });

    res.json({ ok: true, data: { items, total, limit, offset } });
  } catch (err) {
    next(err);
  }
});

app.get('/api/gp-prereg/stats', (req, res, next) => {
  try {
    const db = getDb();
    const total = db.prepare('SELECT COUNT(*) AS n FROM gp_prereg_games').get().n;
    const newCount = db.prepare('SELECT COUNT(*) AS n FROM gp_prereg_games WHERE is_new = 1').get().n;
    const allRows = db.prepare('SELECT regions_json FROM gp_prereg_games').all();
    const perRegion = {};
    for (const region of GP_PREREG_REGIONS) perRegion[region.code] = 0;
    for (const row of allRows) {
      try {
        const regions = JSON.parse(row.regions_json || '[]') || [];
        for (const code of regions) {
          if (perRegion[code] !== undefined) perRegion[code] += 1;
        }
      } catch { /* ignore invalid row */ }
    }

    const getConfig = key => db.prepare(
      "SELECT config_value FROM system_config WHERE config_group = 'gp_prereg_monitor' AND config_key = ?"
    ).get(key)?.config_value || null;
    const lastRunAt = getConfig('last_run_at');
    const lastSummaryRaw = getConfig('last_run_summary');
    let lastRunSummary = null;
    try { lastRunSummary = lastSummaryRaw ? JSON.parse(lastSummaryRaw) : null; } catch { lastRunSummary = null; }

    res.json({
      ok: true,
      data: {
        total,
        newCount,
        perRegion,
        lastRunAt,
        lastRunSummary,
        regions: GP_PREREG_REGIONS,
        running: monitorState.running,
        runStartedAt: monitorState.startedAt,
        lastError: monitorState.error,
      },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/gp-prereg/mark-viewed', (req, res, next) => {
  try {
    const db = getDb();
    const body = req.body || {};
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    let affected = 0;

    if (body.all === true) {
      affected = db.prepare('UPDATE gp_prereg_games SET is_new = 0, updated_at = ? WHERE is_new = 1').run(now).changes;
    } else if (Array.isArray(body.packages) && body.packages.length) {
      const stmt = db.prepare('UPDATE gp_prereg_games SET is_new = 0, updated_at = ? WHERE package_name = ? AND is_new = 1');
      const tx = db.transaction((packages) => {
        for (const pkg of packages) affected += stmt.run(now, String(pkg)).changes;
      });
      tx(body.packages);
    } else {
      return res.status(400).json({ ok: false, error: 'packages 数组或 all=true 必填' });
    }

    res.json({ ok: true, data: { affected } });
  } catch (err) {
    next(err);
  }
});

app.post('/api/gp-prereg/run', (req, res) => {
  if (monitorState.running) {
    return res.status(409).json({ ok: false, error: '抓取正在进行中，请稍候' });
  }
  const body = req.body || {};
  const regions = Array.isArray(body.regions) ? body.regions.map(code => String(code).toUpperCase()) : [];
  monitorState.running = true;
  monitorState.error = null;
  monitorState.startedAt = new Date().toISOString();
  runMonitor({
    regions,
    delayMs: Number.isFinite(Number(body.delayMs)) ? Number(body.delayMs) : undefined,
    timeoutMs: Number.isFinite(Number(body.timeoutMs)) ? Number(body.timeoutMs) : undefined,
  })
    .then((summary) => {
      console.log(`[server] 抓取完成: 解析 ${summary.totalParsed}，新增 ${summary.totalNew}`);
    })
    .catch((err) => {
      monitorState.error = err.message || String(err);
      console.error('[server] 抓取失败:', err.message || err);
    })
    .finally(() => {
      monitorState.running = false;
      monitorState.startedAt = null;
    });
  res.json({ ok: true, data: { started: true } });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, data: { status: 'ok', time: new Date().toISOString() } });
});

app.use((err, req, res, _next) => {
  console.error('[server] error:', err);
  res.status(500).json({ ok: false, error: err?.message || 'internal error' });
});

app.listen(port, host, () => {
  console.log(`[server] Play Store Pre-reg Monitor: http://${host}:${port}`);
});
