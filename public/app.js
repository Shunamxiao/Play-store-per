(() => {
  'use strict';

  const PAGE_SIZE = 20;
  const STORAGE_KEYS = {
    region: 'gp_prereg_filter_region',
    onlyNew: 'gp_prereg_filter_only_new',
  };

  const state = {
    page: 0,
    total: 0,
    list: [],
    stats: null,
    loading: false,
    running: false,
    pollingTimer: null,
    filters: {
      region: localStorage.getItem(STORAGE_KEYS.region) || 'all',
      onlyNew: localStorage.getItem(STORAGE_KEYS.onlyNew) === '1',
      search: '',
    },
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    statTotal: $('stat-total'),
    statNew: $('stat-new'),
    statRegions: $('stat-regions'),
    statLastRun: $('stat-last-run'),
    runningDot: $('running-dot'),
    runningText: $('running-text'),
    region: $('filter-region'),
    onlyNew: $('filter-new'),
    search: $('filter-search'),
    issueCount: $('issue-count'),
    error: $('error-box'),
    tbody: $('table-body'),
    empty: $('empty-state'),
    pageInfo: $('page-info'),
    prev: $('btn-prev'),
    next: $('btn-next'),
    toast: $('toast'),
    run: $('btn-run'),
    markAll: $('btn-mark-all'),
    searchBtn: $('btn-search'),
    resetBtn: $('btn-reset'),
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function persistFilters() {
    localStorage.setItem(STORAGE_KEYS.region, state.filters.region);
    localStorage.setItem(STORAGE_KEYS.onlyNew, state.filters.onlyNew ? '1' : '0');
  }

  let toastTimer = null;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2200);
  }

  function showError(message) {
    els.error.textContent = message || '';
    els.error.hidden = !message;
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
    }
    return data.data;
  }

  function formatDate(value) {
    return value ? String(value).slice(0, 10) : '-';
  }

  function formatRelativeTime(value) {
    if (!value) return '-';
    const time = new Date(value).getTime();
    if (!Number.isFinite(time)) return String(value);
    const diff = Date.now() - time;
    if (diff < 60_000) return '刚刚';
    if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
    return `${Math.floor(diff / 86400_000)} 天前`;
  }

  function renderRegionsSelect(regions) {
    const current = state.filters.region;
    const options = [{ code: 'all', label: '全部地区' }, ...(regions || [])];
    els.region.innerHTML = options
      .map(item => `<option value="${escapeHtml(item.code)}">${escapeHtml(item.label)} (${escapeHtml(item.code)})</option>`)
      .join('');
    els.region.value = options.some(item => item.code === current) ? current : 'all';
    state.filters.region = els.region.value;
  }

  function renderStats(data) {
    state.stats = data;
    state.running = !!data.running;
    els.statTotal.textContent = String(data.total ?? 0);
    els.statNew.textContent = String(data.newCount ?? 0);
    els.statLastRun.textContent = formatRelativeTime(data.lastRunAt);
    els.statLastRun.title = data.lastRunAt || '';
    renderRegionsSelect(data.regions || []);

    const perRegion = data.perRegion || {};
    els.statRegions.innerHTML = (data.regions || [])
      .map(region => `<span class="region-chip">${escapeHtml(region.label)} <b>${Number(perRegion[region.code] || 0)}</b></span>`)
      .join('');

    els.runningDot.classList.toggle('is-running', state.running);
    els.runningText.hidden = !state.running;
    els.run.disabled = state.running;
    els.run.textContent = state.running ? '抓取中…' : '立即抓取';
    els.markAll.disabled = !data.newCount;
  }

  function renderTable() {
    const items = state.list;
    els.tbody.innerHTML = items.map(item => {
      const icon = item.icon_url
        ? `<span class="game-icon"><img src="${escapeHtml(item.icon_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('fallback');this.parentNode.textContent='GP';" /></span>`
        : '<span class="game-icon fallback">GP</span>';
      const title = escapeHtml(item.title || item.package_name);
      const pkg = escapeHtml(item.package_name);
      const gpUrl = escapeHtml(item.gp_url || `https://play.google.com/store/apps/details?id=${encodeURIComponent(item.package_name)}`);
      const regionChips = (item.region_labels || [])
        .map(region => `<span class="region-chip" title="${escapeHtml(region.label)}">${escapeHtml(region.code)}</span>`)
        .join('');
      const newBadge = item.is_new ? '<span class="pill-new">新增</span>' : '';
      const viewedButton = item.is_new
        ? `<button class="btn link" type="button" data-action="mark-viewed" data-package="${pkg}" title="标记已查看">✓ 已查看</button>`
        : '';
      return `
        <tr class="${item.is_new ? 'is-new' : ''}">
          <td>${icon}</td>
          <td><a class="pkg-link" href="${gpUrl}" target="_blank" rel="noopener noreferrer">${pkg}</a>${newBadge}</td>
          <td><div class="game-title">${title}</div></td>
          <td>${regionChips || '-'}</td>
          <td class="cell-date">${escapeHtml(formatDate(item.first_seen_at))}</td>
          <td class="cell-date">${escapeHtml(formatDate(item.last_seen_at))}</td>
          <td>
            <div class="actions">
              <a class="btn link" href="${gpUrl}" target="_blank" rel="noopener noreferrer">GP</a>
              <button class="btn link" type="button" data-action="copy" data-package="${pkg}">复制</button>
              ${viewedButton}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    els.empty.hidden = items.length > 0;
    const totalPages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
    els.pageInfo.textContent = `第 ${state.page + 1} / ${totalPages} 页`;
    els.prev.disabled = state.page <= 0;
    els.next.disabled = state.page >= totalPages - 1;
    els.issueCount.textContent = `共 ${state.total} 条`;
  }

  async function loadStats() {
    const data = await request('/api/gp-prereg/stats');
    renderStats(data);
    return data;
  }

  async function loadList(page = state.page) {
    if (state.loading) return;
    state.loading = true;
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      if (state.filters.region !== 'all') params.set('region', state.filters.region);
      if (state.filters.onlyNew) params.set('is_new', '1');
      if (state.filters.search.trim()) params.set('search', state.filters.search.trim());
      const data = await request(`/api/gp-prereg/games?${params.toString()}`);
      state.list = data.items || [];
      state.total = data.total || 0;
      state.page = page;
      renderTable();
    } finally {
      state.loading = false;
    }
  }

  async function refreshAll() {
    try {
      showError('');
      await Promise.all([loadStats(), loadList(0)]);
    } catch (err) {
      showError(err.message || '加载失败');
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const input = document.createElement('textarea');
      input.value = text;
      document.body.appendChild(input);
      input.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      document.body.removeChild(input);
    }
    toast(`已复制包名：${text}`);
  }

  async function markViewed(pkg) {
    try {
      await request('/api/gp-prereg/mark-viewed', {
        method: 'POST',
        body: JSON.stringify({ packages: [pkg] }),
      });
      const item = state.list.find(row => row.package_name === pkg);
      if (item) item.is_new = false;
      renderTable();
      await loadStats();
      toast('已标记为已查看');
    } catch (err) {
      showError(err.message || '操作失败');
    }
  }

  async function markAllViewed() {
    if (!state.stats?.newCount) return;
    if (!window.confirm(`将全部 ${state.stats.newCount} 条标为已查看？`)) return;
    try {
      await request('/api/gp-prereg/mark-viewed', {
        method: 'POST',
        body: JSON.stringify({ all: true }),
      });
      await refreshAll();
      toast('已全部标为已查看');
    } catch (err) {
      showError(err.message || '操作失败');
    }
  }

  function stopPolling() {
    if (state.pollingTimer) {
      clearInterval(state.pollingTimer);
      state.pollingTimer = null;
    }
  }

  async function pollRun() {
    try {
      const data = await loadStats();
      if (!data.running) {
        stopPolling();
        await loadList(0);
        toast(data.lastError ? `抓取失败：${data.lastError}` : '抓取完成');
      }
    } catch (err) {
      showError(err.message || '获取抓取状态失败');
    }
  }

  async function runMonitor() {
    if (state.running) return;
    try {
      showError('');
      await request('/api/gp-prereg/run', { method: 'POST', body: JSON.stringify({}) });
      state.running = true;
      renderStats({ ...state.stats, running: true });
      stopPolling();
      state.pollingTimer = setInterval(pollRun, 2500);
      toast('已开始抓取各地区预注册列表');
    } catch (err) {
      showError(err.message || '触发抓取失败');
    }
  }

  function bindEvents() {
    els.run.addEventListener('click', runMonitor);
    els.markAll.addEventListener('click', markAllViewed);
    els.region.addEventListener('change', () => {
      state.filters.region = els.region.value;
      persistFilters();
      loadList(0).catch(err => showError(err.message));
    });
    els.onlyNew.addEventListener('change', () => {
      state.filters.onlyNew = els.onlyNew.checked;
      persistFilters();
      loadList(0).catch(err => showError(err.message));
    });
    els.search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        state.filters.search = els.search.value;
        loadList(0).catch(err => showError(err.message));
      }
    });
    els.searchBtn.addEventListener('click', () => {
      state.filters.search = els.search.value;
      loadList(0).catch(err => showError(err.message));
    });
    els.resetBtn.addEventListener('click', () => {
      state.filters = { region: 'all', onlyNew: false, search: '' };
      els.region.value = 'all';
      els.onlyNew.checked = false;
      els.search.value = '';
      persistFilters();
      loadList(0).catch(err => showError(err.message));
    });
    els.prev.addEventListener('click', () => {
      if (state.page > 0) loadList(state.page - 1).catch(err => showError(err.message));
    });
    els.next.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
      if (state.page < totalPages - 1) loadList(state.page + 1).catch(err => showError(err.message));
    });
    els.tbody.addEventListener('click', (event) => {
      const target = event.target.closest('[data-action]');
      if (!target) return;
      const pkg = target.getAttribute('data-package');
      const action = target.getAttribute('data-action');
      if (!pkg) return;
      if (action === 'copy') copyText(pkg);
      else if (action === 'mark-viewed') markViewed(pkg);
    });
  }

  async function init() {
    els.onlyNew.checked = state.filters.onlyNew;
    els.search.value = state.filters.search;
    bindEvents();
    await refreshAll();
  }

  init().catch((err) => showError(err.message || '初始化失败'));
})();
