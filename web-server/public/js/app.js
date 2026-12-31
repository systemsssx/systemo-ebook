(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // ── 4 套对称清雅色盘（与 Zero-Learn Studio & AGY Pocket 一致） ──────────────
  const PALETTES = {
    U02: {
      id: 'U02', name: '素笺胡桃', group: 'light',
      main: '#F4EFE6', panel: '#FAF7F1', slot: '#E9E1D3', focus: '#EFE9DD',
      inkMain: '#22170F', inkBody: '#3A2B1F', inkMuted: '#634E3A', inkFaint: '#826B55',
      accentFocus: '#5C3D24', accentBright: '#B8925A', accentText: '#FAF7F1', accentAux: '#8E6E3E',
      ruleOuter: '#CBBBA3', semOk: '#435A38', semWarn: '#856128', semErr: '#7D3F30'
    },
    U12: {
      id: 'U12', name: '深夜浓咖', group: 'dark',
      main: '#171412', panel: '#201C19', slot: '#13100E', focus: '#2A2420',
      inkMain: '#EFEAE0', inkBody: '#C7BEB2', inkMuted: '#8F8478', inkFaint: '#6B6157',
      accentFocus: '#362D25', accentBright: '#C8B48E', accentText: '#EFEAE0', accentAux: '#9B8974',
      ruleOuter: '#3A322C', semOk: '#7C9A7E', semWarn: '#C7A367', semErr: '#B56E61'
    },
    U08: {
      id: 'U08', name: '素瓷青花', group: 'light',
      main: '#F6F7FA', panel: '#FAFBFD', slot: '#EBF0F6', focus: '#F0F4F9',
      inkMain: '#141D2B', inkBody: '#2C384A', inkMuted: '#5B697E', inkFaint: '#8794A8',
      accentFocus: '#1F4477', accentBright: '#8FB0D9', accentText: '#FAFBFD', accentAux: '#7E90A8',
      ruleOuter: '#C0CAD7', semOk: '#2F5E5B', semWarn: '#826B3F', semErr: '#85454A'
    },
    U11: {
      id: 'U11', name: '徕卡暗房', group: 'dark',
      main: '#141517', panel: '#1C1E21', slot: '#101113', focus: '#24272B',
      inkMain: '#ECEEF1', inkBody: '#BEC3CA', inkMuted: '#868D97', inkFaint: '#626872',
      accentFocus: '#2B2F36', accentBright: '#D2D6DC', accentText: '#ECEEF1', accentAux: '#8B929C',
      ruleOuter: '#30353C', semOk: '#6A9985', semWarn: '#BFA16A', semErr: '#B86D6D'
    }
  };

  // ── 全局状态 ────────────────────────────────────────────────────────────────
  const state = {
    authenticated: false,
    activeTab: 'download', // 'download' | 'make' | 'transfer'
    themeId: localStorage.getItem('epweb_theme') || 'U02',
    lastLightTheme: localStorage.getItem('epweb_light_theme') || 'U02',
    lastDarkTheme: localStorage.getItem('epweb_dark_theme') || 'U12',
    afterMode: 'auto', // 'auto' (一步成书 -> 传输) | 'studio' (送入制作)
    activeQuery: '',
    proMaxState: null,
    recentQueries: loadRecentQueries(),
    zlib: { installed: true, loggedIn: false },
    proxy: { enabled: false, ready: false },
    transfer: { kindleReady: false, recentWifiUrls: [] },
    tasks: [],
    readyBooks: [],      // 最近生成/上传待传的 EPUB 队列
    selectedBookId: '',  // 当前在「传输」页选中的待传 EPUB
    wifiUrlInput: '',
    draft: null,         // 当前在「制作」页编辑的 TXT 草稿
    makeBusy: false,
    activeSheet: null,   // null | 'settings' | 'tasks' | 'linovelib' | 'kindle-auth'
    kindleRemote: {
      active: false,
      starting: false,
      timer: 0,
      inFlight: false,
      lastSeq: 0,
      lastBlobUrl: '',
      viewW: 390,
      viewH: 580,
      focusedType: 'none',
      showSecret: false
    },
    lnInfo: null,
    lnSelectedVols: new Set(),
    dismissedTaskId: null,
    clearArmed: false,
    eventSource: null,
    toastTimer: 0
  };

  function loadRecentQueries() {
    try {
      const arr = JSON.parse(localStorage.getItem('epweb_recent_q') || '[]');
      return Array.isArray(arr) ? arr.slice(0, 6) : [];
    } catch { return []; }
  }

  function pushRecentQuery(q) {
    const clean = String(q || '').trim();
    if (!clean) return;
    state.recentQueries = [clean, ...state.recentQueries.filter((x) => x !== clean)].slice(0, 6);
    localStorage.setItem('epweb_recent_q', JSON.stringify(state.recentQueries));
  }

  // ── 配色引擎 ────────────────────────────────────────────────────────────────
  function applyTheme(id) {
    const p = PALETTES[id] || PALETTES.U02;
    state.themeId = p.id;
    localStorage.setItem('epweb_theme', p.id);
    if (p.group === 'dark') {
      state.lastDarkTheme = p.id;
      localStorage.setItem('epweb_dark_theme', p.id);
    } else {
      state.lastLightTheme = p.id;
      localStorage.setItem('epweb_light_theme', p.id);
    }
    const r = document.documentElement;
    const s = r.style;
    s.setProperty('--bg-main', p.main);
    s.setProperty('--bg-panel', p.panel);
    s.setProperty('--bg-slot', p.slot);
    s.setProperty('--bg-focus', p.focus);
    s.setProperty('--ink-main', p.inkMain);
    s.setProperty('--ink-body', p.inkBody);
    s.setProperty('--ink-muted', p.inkMuted);
    s.setProperty('--ink-faint', p.inkFaint);
    s.setProperty('--accent-focus', p.accentFocus);
    s.setProperty('--accent-bright', p.accentBright);
    s.setProperty('--accent-text', p.accentText);
    s.setProperty('--accent-aux', p.accentAux);
    s.setProperty('--rule-outer', p.ruleOuter);
    s.setProperty('--sem-ok', p.semOk);
    s.setProperty('--sem-warn', p.semWarn);
    s.setProperty('--sem-err', p.semErr);
    r.setAttribute('data-theme-group', p.group);

    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', p.main);

    const ico = $('themeIco');
    if (ico) {
      ico.innerHTML = p.group === 'dark'
        ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>'
        : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }
  }

  // ── 工具函数 ────────────────────────────────────────────────────────────────
  function showToast(msg, ms = 2400) {
    const elNode = $('toast');
    elNode.textContent = String(msg || '');
    elNode.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => elNode.classList.remove('show'), ms);
  }

  function clearEl(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const ch of children) {
      if (ch === null || ch === undefined || ch === false) continue;
      node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (x) => String(x).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function apiFetch(url, opts = {}) {
    const init = Object.assign({ credentials: 'same-origin' }, opts);
    if (opts.json !== undefined) {
      init.method = init.method || 'POST';
      init.headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers || {});
      init.body = JSON.stringify(opts.json);
      delete init.json;
    }
    const resp = await fetch(url, init);
    if (resp.status === 401 && !url.startsWith('/api/auth/')) {
      showAuthGate();
      throw new Error('登录已过期，请重新输入 PIN');
    }
    const ct = resp.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await resp.json() : await resp.text();
    if (!resp.ok) throw new Error((data && data.error) || `HTTP ${resp.status}`);
    return data;
  }

  // ── iPhone 系统分享（Apple 图书 / Kindle App / 文件）与直下双通道 ────────────
  async function sendBookToPhone(book, preferShare = true) {
    if (!book || !book.id) return;
    const dlUrl = `/api/library/download/${encodeURIComponent(book.id)}`;
    const safeFile = book.file || `${book.title || 'book'}.epub`;
    const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

    if (preferShare && isTouch && navigator.share && navigator.canShare) {
      showToast('正在呼出系统分享…', 3500);
      try {
        const resp = await fetch(dlUrl, { credentials: 'same-origin' });
        if (!resp.ok) throw new Error('拉取文件失败');
        const blob = await resp.blob();
        const fileObj = new File([blob], safeFile, { type: 'application/epub+zip' });
        if (navigator.canShare({ files: [fileObj] })) {
          await navigator.share({ files: [fileObj], title: safeFile });
          showToast('已打开系统分享');
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = safeFile;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('已开始下载 EPUB');
  }

  // ── 认证与 3 栏切换 ─────────────────────────────────────────────────────────
  function showAuthGate() {
    state.authenticated = false;
    closeSheet();
    closeEventSource();
    $('topBar').classList.add('hidden');
    $('bottomNav').classList.add('hidden');
    $('viewDownload').classList.add('hidden');
    $('viewMake').classList.add('hidden');
    $('viewTransfer').classList.add('hidden');
    $('transferBar').classList.add('hidden');
    $('viewAuth').classList.remove('hidden');
    $('pinInput').value = '';
    $('authErr').textContent = '';
    setTimeout(() => { try { $('pinInput').focus(); } catch {} }, 120);
  }

  const TAB_TITLES = { download: '下载', make: '制作', transfer: '传输' };

  function switchTab(tab) {
    state.activeTab = tab;
    $('topPageTitle').textContent = TAB_TITLES[tab] || '下载';
    $('viewDownload').classList.toggle('hidden', tab !== 'download');
    $('viewMake').classList.toggle('hidden', tab !== 'make');
    $('viewTransfer').classList.toggle('hidden', tab !== 'transfer');
    document.querySelectorAll('.nav-tab').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.nav === tab);
    });
    if (tab === 'make') renderMakeStage();
    if (tab === 'transfer') {
      refreshReadyBooks().catch(() => {});
      renderTransferStage();
    }
  }

  function syncSelectedBook() {
    if (!state.readyBooks.length) {
      state.selectedBookId = '';
    } else if (!state.readyBooks.some((b) => b.id === state.selectedBookId)) {
      state.selectedBookId = state.readyBooks[0].id;
    }
    $('navTransferDot').classList.toggle('show', state.readyBooks.length > 0 && state.activeTab !== 'transfer');
  }

  function getSelectedBook() {
    return state.readyBooks.find((b) => b.id === state.selectedBookId) || state.readyBooks[0] || null;
  }

  async function refreshReadyBooks() {
    const res = await apiFetch('/api/library/list');
    if (res && res.ok && Array.isArray(res.books)) {
      state.readyBooks = res.books;
      syncSelectedBook();
      renderTransferStage();
    }
  }

  async function enterApp() {
    state.authenticated = true;
    $('viewAuth').classList.add('hidden');
    $('topBar').classList.remove('hidden');
    $('bottomNav').classList.remove('hidden');

    try {
      const data = await apiFetch('/api/bootstrap');
      state.proxy = data.proxy || {};
      state.zlib = data.zlib || {};
      state.transfer = data.transfer || { kindleReady: false, recentWifiUrls: [] };
      if (!state.wifiUrlInput && Array.isArray(state.transfer.recentWifiUrls) && state.transfer.recentWifiUrls.length) {
        state.wifiUrlInput = state.transfer.recentWifiUrls[0];
      }
      state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
      state.readyBooks = Array.isArray(data.books) ? data.books : [];
      syncSelectedBook();

      renderTopStatus();
      renderDownloadStage();
      renderMakeStage();
      renderTransferStage();
      renderTransferBar();
      switchTab(state.activeTab);
      connectEventSource();
    } catch (e) {
      showToast(e.message || '加载失败');
    }
  }

  function renderTopStatus() {
    const z = state.zlib || {};
    const dot = $('zlibDot');
    const txt = $('zlibBadgeText');
    dot.classList.remove('is-ok', 'is-err');
    if (z.loggedIn) {
      dot.classList.add('is-ok');
      txt.textContent = (z.quotaKnown && typeof z.dailyRemaining === 'number')
        ? `精校余 ${z.dailyRemaining}`
        : 'Z-Lib 在线';
    } else {
      dot.classList.add('is-err');
      txt.textContent = '未登 Z-Lib';
    }
    $('tasksDot').classList.toggle('show', state.tasks.some((t) => t.status === 'running'));
  }

  // ── SSE 实时同步 ────────────────────────────────────────────────────────────
  function closeEventSource() {
    if (state.eventSource) {
      try { state.eventSource.close(); } catch {}
      state.eventSource = null;
    }
  }

  function connectEventSource() {
    closeEventSource();
    if (!state.authenticated) return;
    const es = new EventSource('/api/events');
    state.eventSource = es;

    es.addEventListener('task', (e) => {
      try { upsertTask(JSON.parse(e.data)); } catch {}
    });
    es.addEventListener('proxy', (e) => {
      try {
        state.proxy = JSON.parse(e.data);
        if (state.activeSheet === 'settings') renderSettingsSheet();
      } catch {}
    });
    es.addEventListener('zlib', (e) => {
      try {
        state.zlib = JSON.parse(e.data);
        renderTopStatus();
        renderDownloadStage();
        if (state.activeSheet === 'settings') renderSettingsSheet();
      } catch {}
    });
    es.addEventListener('library', () => {
      refreshReadyBooks().catch(() => {});
    });
    es.addEventListener('transfer', (e) => {
      try {
        const data = JSON.parse(e.data);
        state.transfer = data;
        renderTransferStage();
        if (state.activeSheet === 'kindle-auth') {
          if (data && data.authEvent === 'authorized' && data.kindleReady) {
            stopKindleRemoteSession(false);
            closeSheet();
            showToast('Kindle 授权成功，现在可以直接发书了');
          } else if (!state.kindleRemote.active && !state.kindleRemote.starting) {
            renderKindleAuthSheet();
          }
        }
        if (state.activeSheet === 'settings') renderSettingsSheet();
      } catch {}
    });
  }

  function upsertTask(task) {
    if (!task || !task.id) return;
    const prev = state.tasks.find((t) => t.id === task.id);
    const justFinished = prev && prev.status === 'running' && task.status === 'done';

    const idx = state.tasks.findIndex((t) => t.id === task.id);
    if (idx >= 0) state.tasks[idx] = task;
    else state.tasks.unshift(task);
    state.tasks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (state.tasks.length > 25) state.tasks = state.tasks.slice(0, 25);
    if (task.status === 'running' && state.dismissedTaskId === task.id) {
      state.dismissedTaskId = null;
    }

    if (justFinished && task.result) {
      if (task.result.mode === 'epub' && task.result.bookId) {
        state.selectedBookId = task.result.bookId;
        refreshReadyBooks().catch(() => {});
      } else if (task.result.mode === 'draft' && task.result.draftId) {
        loadDraftIntoMake(task.result.draftId, false);
      }
    }

    renderTopStatus();
    renderTransferBar();
    if (state.activeSheet === 'tasks') renderTasksSheet();
  }

  // ── 悬浮进度条 ──────────────────────────────────────────────────────────────
  function renderTransferBar() {
    const bar = $('transferBar');
    const running = state.tasks.find((t) => t.status === 'running');
    const recentDone = !running
      ? state.tasks.find((t) => (t.status === 'done' || t.status === 'error') && t.id !== state.dismissedTaskId && (Date.now() - (t.updatedAt || 0)) < 15 * 60 * 1000)
      : null;

    const target = running || recentDone;
    if (!target) {
      bar.classList.add('hidden');
      clearEl(bar);
      return;
    }

    bar.classList.remove('hidden');
    clearEl(bar);

    const info = el('div', { className: 'transfer-info', onClick: openTasksSheet },
      el('div', { className: 'transfer-name', text: target.title || '任务' }),
      el('div', { className: 'transfer-step', text: target.error || target.stepText || '' })
    );

    const actions = el('div', { className: 'row-right' });
    if (target.status === 'running') {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'btn-pill',
        text: '取消',
        onClick: () => apiFetch('/api/tasks/cancel', { json: { taskId: target.id } }).catch(() => {})
      }));
    } else if (target.status === 'done' && target.result) {
      if (target.result.mode === 'epub' && target.result.bookId) {
        actions.appendChild(el('button', {
          type: 'button',
          className: 'btn-pill is-accent',
          text: '去传输',
          onClick: () => {
            state.selectedBookId = target.result.bookId;
            state.dismissedTaskId = target.id;
            renderTransferBar();
            switchTab('transfer');
          }
        }));
      } else if (target.result.mode === 'draft' && target.result.draftId) {
        actions.appendChild(el('button', {
          type: 'button',
          className: 'btn-pill is-accent',
          text: '去制作',
          onClick: () => {
            state.dismissedTaskId = target.id;
            renderTransferBar();
            loadDraftIntoMake(target.result.draftId, true);
          }
        }));
      } else if (target.result.mode === 'linovelib-pick' && target.result.novelId) {
        actions.appendChild(el('button', {
          type: 'button',
          className: 'btn-pill is-accent',
          text: '选分卷',
          onClick: () => openLinovelibSheet(String(target.result.novelId))
        }));
      }
      actions.appendChild(el('button', {
        type: 'button',
        className: 'ghost-icon-btn',
        style: { width: '28px', height: '28px' },
        'aria-label': '关闭',
        html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
        onClick: () => { state.dismissedTaskId = target.id; renderTransferBar(); }
      }));
    } else {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'ghost-icon-btn',
        style: { width: '28px', height: '28px' },
        'aria-label': '关闭',
        html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
        onClick: () => { state.dismissedTaskId = target.id; renderTransferBar(); }
      }));
    }

    bar.appendChild(el('div', { className: 'transfer-head' }, info, actions));
    if (target.status === 'running') {
      bar.appendChild(el('div', { className: 'transfer-track' },
        el('div', { className: 'transfer-fill', style: { width: `${Math.max(4, Math.min(100, Number(target.percent) || 0))}%` } })
      ));
    }
  }

  // ── TAB 1：下载 ─────────────────────────────────────────────────────────────
  function triggerSearch(queryRaw) {
    const q = String(queryRaw !== undefined ? queryRaw : $('searchInput').value).trim();
    if (!q) {
      state.activeQuery = '';
      state.proMaxState = null;
      renderDownloadStage();
      return;
    }
    if (queryRaw !== undefined) $('searchInput').value = q;
    state.activeQuery = q;
    state.proMaxState = null;
    pushRecentQuery(q);
    renderDownloadStage();
  }

  function renderDownloadStage() {
    const host = $('downloadStage');
    clearEl(host);

    if (!state.activeQuery) {
      const empty = el('div', { className: 'calm-empty' },
        el('div', { text: '输入书名搜索精校源或网文源' }),
        el('div', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: state.afterMode === 'auto' ? '下载拆解后自动成书并送入「传输」' : '下载拆解后将自动载入「制作」微调' })
      );
      if (state.recentQueries.length > 0) {
        const chips = el('div', { className: 'recent-chips' });
        for (const rq of state.recentQueries) {
          chips.appendChild(el('button', { type: 'button', className: 'btn-pill', text: rq, onClick: () => triggerSearch(rq) }));
        }
        empty.appendChild(chips);
      }
      host.appendChild(empty);
      return;
    }

    host.appendChild(el('div', { className: 'section-label' },
      el('span', { text: `《${state.activeQuery}》选择书源` }),
      el('button', { type: 'button', style: { fontSize: '12px', color: 'var(--ink-muted)' }, text: '清空', onClick: () => { $('searchInput').value = ''; triggerSearch(''); } })
    ));

    const z = state.zlib || {};
    const quotaText = z.loggedIn
      ? (z.quotaKnown && typeof z.dailyRemaining === 'number'
          ? `余 ${z.dailyRemaining}/${z.dailyAllowed || 10} · 筛最高分 Top 2 拆解重排`
          : '已登录 · 筛最高分 Top 2 拆解重排')
      : '未登录 Z-Library，点此登录';

    const card = el('div', { className: 'rows-card' });

    card.appendChild(el('button', { type: 'button', className: 'list-row', onClick: probeProMaxTop2 },
      el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>' }),
      el('div', { className: 'row-main' },
        el('div', { className: 'row-title-wrap' },
          el('span', { className: 'row-title', text: '精校源 Pro Max' }),
          el('span', { className: 'mini-tag is-accent', text: 'Z-Lib' })
        ),
        el('div', { className: 'row-sub', text: quotaText })
      ),
      el('div', { className: 'row-right', html: '<svg class="ico ico-sm" style="color:var(--ink-faint)" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>' })
    ));

    if (state.proMaxState) {
      const sub = el('div', { className: 'top2-sublist' });
      const pm = state.proMaxState;
      if (pm.loading) {
        sub.appendChild(el('div', { style: { padding: '12px 16px', fontSize: '12.5px', color: 'var(--ink-muted)' }, text: '正在检索并筛选最高分 Top 2…' }));
      } else if (pm.error) {
        sub.appendChild(el('div', { style: { padding: '12px 16px', fontSize: '12.5px', color: 'var(--sem-err)' }, text: pm.error }));
      } else if (!pm.picked || !pm.picked.length) {
        sub.appendChild(el('div', { style: { padding: '12px 16px', fontSize: '12.5px', color: 'var(--ink-muted)' }, text: pm.emptyHint || '未筛出高匹配版本，可改选下方网文源' }));
      } else {
        for (const item of pm.picked) {
          const meta = [item.authorText || '未知作者', item.publisher || '', item.year ? `${item.year}年` : '', item.size || ''].filter(Boolean).join(' · ');
          const tags = el('div', { className: 'top2-tags' });
          for (const b of (item.badges || []).slice(0, 2)) tags.appendChild(el('span', { className: 'mini-tag', text: b }));
          sub.appendChild(el('button', {
            type: 'button',
            className: 'top2-row',
            onClick: () => startZlibDownload(item, pm.queryTitle, pm.queryAuthor)
          },
            el('span', { className: 'top2-rank', text: `#${item.rank}` }),
            el('div', { className: 'row-main' },
              el('div', { className: 'row-title', text: item.name }),
              el('div', { className: 'row-sub', text: meta }),
              tags
            ),
            el('span', { className: 'mini-tag', text: `${String(item.extension || '').toUpperCase()} ${item.score}` })
          ));
        }
      }
      card.appendChild(sub);
    }

    card.appendChild(el('button', { type: 'button', className: 'list-row', onClick: () => startNovelDownload('jx') },
      el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>' }),
      el('div', { className: 'row-main' },
        el('div', { className: 'row-title', text: '精校源（UU 看书）' }),
        el('div', { className: 'row-sub', text: '完本与长篇网文，不扣 Z-Lib 次数' })
      ),
      el('div', { className: 'row-right', html: '<svg class="ico ico-sm" style="color:var(--ink-faint)" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>' })
    ));

    card.appendChild(el('button', { type: 'button', className: 'list-row', onClick: () => startNovelDownload('ordinary') },
      el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>' }),
      el('div', { className: 'row-main' },
        el('div', { className: 'row-title', text: '常规源（笔趣阁 / 久久）' }),
        el('div', { className: 'row-sub', text: '连载与冷门作品，不扣 Z-Lib 次数' })
      ),
      el('div', { className: 'row-right', html: '<svg class="ico ico-sm" style="color:var(--ink-faint)" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>' })
    ));

    host.appendChild(card);
  }

  async function probeProMaxTop2() {
    if (!state.activeQuery) return;
    if (!state.zlib.loggedIn) {
      openSettingsSheet();
      showToast('请先登录 Z-Library');
      return;
    }
    state.proMaxState = { loading: true };
    renderDownloadStage();
    try {
      const res = await apiFetch('/api/zlib/search-top', { json: { query: state.activeQuery } });
      if (res.status) { state.zlib = res.status; renderTopStatus(); }
      if (res.needLogin) {
        state.proMaxState = null;
        renderDownloadStage();
        openSettingsSheet();
        showToast(res.error || '请重新登录 Z-Library');
        return;
      }
      state.proMaxState = {
        loading: false,
        error: res.ok ? '' : (res.error || '检索失败'),
        picked: Array.isArray(res.picked) ? res.picked : [],
        totalRaw: res.totalRaw || 0,
        emptyHint: res.emptyHint || '',
        onlyPdfCount: res.onlyPdfCount || 0,
        queryTitle: res.queryTitle || state.activeQuery,
        queryAuthor: res.queryAuthor || ''
      };
      renderDownloadStage();
    } catch (e) {
      state.proMaxState = { loading: false, error: `${e.message}（可在设置中开启节点后重试）` };
      renderDownloadStage();
    }
  }

  async function startZlibDownload(book, queryTitle, queryAuthor) {
    try {
      const r = await apiFetch('/api/zlib/download', {
        json: { book, queryTitle: queryTitle || state.activeQuery, queryAuthor: queryAuthor || '', autoBuild: state.afterMode === 'auto' }
      });
      if (r && r.task) {
        upsertTask(r.task);
        showToast(state.afterMode === 'auto' ? '下载重排中，完成后送入传输' : '下载拆解中，完成后载入制作');
      }
    } catch (e) { showToast(e.message || '下载启动失败'); }
  }

  async function startNovelDownload(mode) {
    if (!state.activeQuery) return;
    try {
      const r = await apiFetch('/api/novel/download', {
        json: { query: state.activeQuery, mode, autoBuild: state.afterMode === 'auto' }
      });
      if (r && r.task) {
        upsertTask(r.task);
        showToast(mode === 'jx' ? '已启动 UU 精校源抓取' : '已启动常规源抓取');
      }
    } catch (e) { showToast(e.message || '抓取启动失败'); }
  }

  // ── TAB 2：制作（独立主栏，简洁一屏） ───────────────────────────────────────
  async function loadDraftIntoMake(draftId, goTab = true) {
    try {
      const res = await apiFetch(`/api/studio/draft/${encodeURIComponent(draftId)}`);
      if (res && res.ok && res.draft) {
        state.draft = res.draft;
        renderMakeStage();
        if (goTab) switchTab('make');
        showToast(`已载入《${res.draft.title}》`);
      }
    } catch (e) { showToast(e.message || '载入草稿失败'); }
  }

  function renderMakeStage() {
    const host = $('makeStage');
    clearEl(host);
    const d = state.draft;

    // 1. TXT 源文件条
    const fileCard = el('div', { className: 'rows-card' },
      el('div', { className: 'list-row' },
        el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' }),
        el('div', { className: 'row-main' },
          el('div', { className: 'row-title', text: d ? d.fileName : '尚未加载 TXT 文件' }),
          el('div', { className: 'row-sub', text: d ? `${formatSize(d.sizeBytes)} · 识别 ${(d.chapters || []).length} 章` : '上传 .txt 或承接下载拆解' })
        ),
        el('button', { type: 'button', className: 'row-act-btn', text: d ? '换文件' : '上传 TXT', onClick: () => $('globalTxtFile').click() })
      )
    );
    host.appendChild(fileCard);

    // 2. 书名 / 作者 / 封面精简卡
    const covBox = el('div', { className: 'studio-cover' });
    if (d && d.coverDataUri) covBox.appendChild(el('img', { src: d.coverDataUri, alt: '' }));
    else covBox.textContent = '无封面';

    const titleInp = el('input', {
      className: 'field-input',
      type: 'text',
      placeholder: '书名',
      value: d ? (d.title || '') : '',
      onInput: () => { if (state.draft) state.draft.title = titleInp.value; }
    });
    const authorInp = el('input', {
      className: 'field-input',
      type: 'text',
      placeholder: '作者',
      value: d ? (d.author || '') : '',
      onInput: () => { if (state.draft) state.draft.author = authorInp.value; }
    });

    const metaBtn = el('button', {
      type: 'button',
      className: 'btn-pill',
      text: '联网补封面',
      onClick: async () => {
        const title = titleInp.value.trim();
        if (!title) { showToast('请先填书名'); return; }
        metaBtn.disabled = true;
        metaBtn.textContent = '检索中…';
        try {
          const res = await apiFetch('/api/studio/meta-lookup', { json: { title, author: authorInp.value.trim() } });
          if (res && res.ok) {
            if (res.author && !authorInp.value.trim()) {
              authorInp.value = res.author;
              if (state.draft) state.draft.author = res.author;
            }
            if (res.cover_data && state.draft) {
              state.draft.coverDataUri = res.cover_data;
              renderMakeStage();
            }
            showToast(res.has_cover || res.has_author ? '已补全作者与封面' : '未查到新信息');
          } else showToast((res && res.error) || '未查到');
        } catch (e) { showToast(e.message); }
        finally { metaBtn.disabled = false; metaBtn.textContent = '联网补封面'; }
      }
    });

    const coverTools = el('div', { className: 'sheet-row-wrap' },
      metaBtn,
      el('button', { type: 'button', className: 'btn-pill', text: '本地选图', onClick: () => { if (!state.draft) { showToast('请先上传 TXT'); return; } $('globalCoverFile').click(); } })
    );
    if (d && d.coverDataUri) {
      coverTools.appendChild(el('button', { type: 'button', className: 'btn-pill', text: '清除封面', onClick: () => { state.draft.coverDataUri = ''; renderMakeStage(); } }));
    }

    host.appendChild(el('div', { className: 'panel-card' },
      el('div', { className: 'studio-meta-grid' },
        covBox,
        el('div', { style: { flex: '1', display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '0' } }, titleInp, authorInp)
      ),
      coverTools
    ));

    // 3. 章节列表（默认折叠收纳）
    if (d) {
      const chs = Array.isArray(d.chapters) ? d.chapters : [];
      const activeCnt = chs.filter((c) => c.active !== false).length;
      const sumText = el('span', { text: `章节目录（保留 ${activeCnt}/${chs.length} 章）` });
      const scroll = el('div', { className: 'chap-scroll' });

      if (!chs.length) {
        scroll.appendChild(el('div', { className: 'row-sub', style: { padding: '6px 0' }, text: '未识别到章节，将整本封装' }));
      } else {
        const cap = Math.min(chs.length, 240);
        for (let i = 0; i < cap; i++) {
          const ch = chs[i];
          const row = el('div', {
            className: 'chap-item' + (ch.active === false ? ' is-off' : ''),
            text: `${i + 1}. ${ch.title}`,
            onClick: () => {
              ch.active = ch.active === false ? true : false;
              row.classList.toggle('is-off', ch.active === false);
              const cur = chs.filter((x) => x.active !== false).length;
              sumText.textContent = `章节目录（保留 ${cur}/${chs.length} 章）`;
            }
          });
          scroll.appendChild(row);
        }
      }

      host.appendChild(el('details', { className: 'fold-box' },
        el('summary', {}, sumText, el('span', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: '展开微调' })),
        el('div', { style: { marginTop: '8px', display: 'flex', justifyContent: 'flex-end' } },
          el('button', {
            type: 'button',
            className: 'btn-pill',
            text: '重新分章',
            onClick: async () => {
              try {
                const pv = await apiFetch('/api/studio/resplit', { json: { draftId: d.id, maxTitleLength: 40 } });
                if (pv.ok) { state.draft.chapters = pv.chapters || []; renderMakeStage(); showToast(`已重分 ${state.draft.chapters.length} 章`); }
              } catch (e) { showToast(e.message); }
            }
          })
        ),
        scroll
      ));
    }

    // 4. 主按钮：生成 EPUB 并直接送入「传输」
    host.appendChild(el('button', {
      type: 'button',
      className: 'btn-primary',
      style: { width: '100%' },
      disabled: (!d || state.makeBusy),
      text: state.makeBusy ? '正在精排生成 EPUB…' : '生成我的格式 EPUB',
      onClick: async () => {
        if (!state.draft || state.makeBusy) return;
        state.makeBusy = true;
        renderMakeStage();
        try {
          const title = titleInp.value.trim() || state.draft.title;
          const author = authorInp.value.trim() || '未知作者';
          const res = await apiFetch('/api/studio/generate', {
            json: { draftId: state.draft.id, title, author, chapters: state.draft.chapters, coverDataUri: state.draft.coverDataUri }
          });
          if (res && res.ok && res.bookId) {
            state.selectedBookId = res.bookId;
            await refreshReadyBooks().catch(() => {});
            showToast(`已生成《${res.fileName}》，请选择传输方式`);
            switchTab('transfer');
          } else showToast((res && res.error) || '生成失败');
        } catch (e) { showToast(e.message || '生成失败'); }
        finally { state.makeBusy = false; renderMakeStage(); }
      }
    }));
  }

  // ── TAB 3：传输（核心传输通道：苹果图书 / 百度网盘 / 云盘 / WiFi） ─────────
  function renderTransferStage() {
    const host = $('transferStage');
    clearEl(host);
    const cur = getSelectedBook();

    // 1. 待传文件条
    host.appendChild(el('div', { className: 'section-label' },
      el('span', { text: '当前待传文件' }),
      el('button', { type: 'button', style: { fontSize: '12px', color: 'var(--ink-muted)' }, text: '+ 传本地 EPUB', onClick: () => $('globalEpubFile').click() })
    ));

    if (cur) {
      const thumb = el('div', { className: 'row-thumb' });
      const mono = (cur.title || cur.file || '书').slice(0, 1);
      if (cur.hasCover) {
        const img = el('img', { src: `/api/library/cover/${encodeURIComponent(cur.id)}?v=${cur.mtime || 1}`, alt: '' });
        img.onerror = () => { clearEl(thumb); thumb.textContent = mono; };
        thumb.appendChild(img);
      } else thumb.textContent = mono;

      const meta = [cur.author || '未知作者', formatSize(cur.size), cur.chapters ? `${cur.chapters}章` : ''].filter(Boolean).join(' · ');

      const fileCard = el('div', { className: 'rows-card' },
        el('div', { className: 'list-row' },
          thumb,
          el('div', { className: 'row-main' },
            el('div', { className: 'row-title', text: cur.title || cur.file }),
            el('div', { className: 'row-sub', text: meta })
          ),
          el('span', { className: 'mini-tag is-accent', text: '就绪' })
        )
      );
      host.appendChild(fileCard);

      // 若有多个刚生成的临时文件，折叠收纳在一条切换栏里
      if (state.readyBooks.length > 1 || state.readyBooks.length === 1) {
        const listWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' } });
        for (const b of state.readyBooks) {
          const isCur = b.id === cur.id;
          listWrap.appendChild(el('button', {
            type: 'button',
            className: 'chap-item',
            style: isCur ? { fontWeight: '640', border: '1px solid var(--accent-aux)' } : {},
            text: `${isCur ? '✓ ' : ''}${b.title || b.file} (${formatSize(b.size)})`,
            onClick: () => { state.selectedBookId = b.id; state.clearArmed = false; renderTransferStage(); }
          }));
        }
        const clearBtn = el('button', {
          type: 'button',
          className: 'btn-soft is-danger',
          style: { height: '30px', fontSize: '12px', marginTop: '6px', alignSelf: 'flex-end' },
          text: state.clearArmed ? '再点一次清空' : '清空临时文件',
          onClick: async () => {
            if (!state.clearArmed) { state.clearArmed = true; renderTransferStage(); return; }
            state.clearArmed = false;
            try {
              await apiFetch('/api/transfer/clear', { method: 'POST', json: {} });
              await refreshReadyBooks();
              showToast('已清空待传文件');
            } catch (e) { showToast(e.message); }
          }
        });
        host.appendChild(el('details', { className: 'fold-box' },
          el('summary', {}, el('span', { text: `切换 / 管理待传文件（共 ${state.readyBooks.length} 个）` }), el('span', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: '展开' })),
          listWrap,
          clearBtn
        ));
      }
    } else {
      host.appendChild(el('div', { className: 'rows-card' },
        el('div', { className: 'list-row' },
          el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>' }),
          el('div', { className: 'row-main' },
            el('div', { className: 'row-title', text: '暂无待传 EPUB' }),
            el('div', { className: 'row-sub', text: '下载或制作完成后自动就绪' })
          ),
          el('button', { type: 'button', className: 'row-act-btn', text: '选文件', onClick: () => $('globalEpubFile').click() })
        )
      ));
    }

    // 2. 传输通道列表（严格只留 3 个核心：本地分享 / Kindle 传书 / WiFi 传输）
    host.appendChild(el('div', { className: 'section-label', style: { marginTop: '4px' } },
      el('span', { text: '传输方式' })
    ));

    const chCard = el('div', { className: 'rows-card' });

    // ① 本地分享（参考 Zero-Learn & AGY Pocket：系统分享进图书/文件 + 直接下载）
    chCard.appendChild(el('div', { className: 'list-row' },
      el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>' }),
      el('div', { className: 'row-main' },
        el('div', { className: 'row-title', text: '本地分享' }),
        el('div', { className: 'row-sub', text: '导入 Apple 图书 / 文件或直下' })
      ),
      el('div', { className: 'row-right' },
        el('button', {
          type: 'button',
          className: 'btn-pill',
          disabled: !cur,
          text: '下载',
          onClick: () => sendBookToPhone(cur, false)
        }),
        el('button', {
          type: 'button',
          className: 'btn-primary',
          style: { height: '30px', padding: '0 13px', fontSize: '12.5px' },
          disabled: !cur,
          text: '分享',
          onClick: () => sendBookToPhone(cur, true)
        })
      )
    ));

    // ② Kindle 传书（独立持久化会话，支持手机页内直接登录 Amazon）
    const kst = (state.transfer && state.transfer.kindleStatus) || {};
    const kindleReady = Boolean(state.transfer && state.transfer.kindleReady);
    const kindleSub = kindleReady
      ? (kst.source === 'desktop' ? '已复用电脑端授权 · 可推送' : '已授权 Amazon · 可推送')
      : '未授权 · 点右侧登录 Amazon';
    chCard.appendChild(el('div', { className: 'list-row' },
      el('div', { className: 'row-icon', html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="9" y1="18" x2="15" y2="18"/></svg>' }),
      el('div', { className: 'row-main' },
        el('div', { className: 'row-title', text: 'Kindle 传书' }),
        el('div', { className: 'row-sub', text: kindleSub })
      ),
      el('div', { className: 'row-right' },
        el('button', {
          type: 'button',
          className: kindleReady ? 'btn-pill' : 'btn-primary',
          style: kindleReady ? {} : { height: '30px', padding: '0 13px', fontSize: '12.5px' },
          text: kindleReady ? '授权' : '去授权',
          onClick: openKindleAuthSheet
        }),
        el('button', {
          type: 'button',
          className: 'row-act-btn',
          disabled: !cur || !kindleReady,
          text: '发送',
          onClick: async () => {
            if (!cur) return;
            try {
              const r = await apiFetch('/api/transfer/kindle', { json: { id: cur.id } });
              if (r && r.task) { upsertTask(r.task); showToast('已启动 Kindle 传书'); }
            } catch (e) { showToast(e.message || 'Kindle 传书失败'); }
          }
        })
      )
    ));

    host.appendChild(chCard);

    // ③ WiFi 传输（折叠收纳，展开输入地址即可发送）
    const wifiInp = el('input', {
      className: 'field-input',
      type: 'url',
      placeholder: '如 192.168.1.8:8080',
      value: state.wifiUrlInput || '',
      onInput: () => { state.wifiUrlInput = wifiInp.value; }
    });
    const recentUrls = (state.transfer && Array.isArray(state.transfer.recentWifiUrls)) ? state.transfer.recentWifiUrls : [];
    const wifiRecentRow = el('div', { className: 'sheet-row-wrap' });
    for (const u of recentUrls.slice(0, 4)) {
      wifiRecentRow.appendChild(el('button', {
        type: 'button',
        className: 'btn-pill',
        text: u.replace(/^https?:\/\//i, ''),
        onClick: () => { wifiInp.value = u; state.wifiUrlInput = u; }
      }));
    }

    host.appendChild(el('details', { className: 'fold-box' },
      el('summary', {}, el('span', { text: 'WiFi 传输（局域网阅读器 / 墨水屏）' }), el('span', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: '展开' })),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' } },
        el('div', { className: 'sheet-row' },
          wifiInp,
          el('button', {
            type: 'button',
            className: 'btn-primary',
            style: { height: '40px' },
            disabled: !cur,
            text: '推送',
            onClick: async () => {
              if (!cur) return;
              const u = wifiInp.value.trim();
              if (!u) { showToast('请先输入阅读器 WiFi 地址'); return; }
              try {
                const r = await apiFetch('/api/transfer/wifi', { json: { id: cur.id, url: u } });
                if (r && r.task) { upsertTask(r.task); showToast('已启动 WiFi 传输'); }
              } catch (e) { showToast(e.message || '启动失败'); }
            }
          })
        ),
        recentUrls.length ? wifiRecentRow : null
      )
    ));
  }

  // ── 统一底部滑出抽屉（设置 / 进度记录 / 轻小说分卷） ────────────────────────
  function openSheet(name, titleText, buildBodyFn) {
    if (state.activeSheet === 'kindle-auth' && name !== 'kindle-auth') {
      stopKindleRemoteSession(true);
    }
    state.activeSheet = name;
    const card = $('sheetCard');
    card.classList.toggle('is-tall', name === 'kindle-auth');
    clearEl(card);
    card.appendChild(el('div', { className: 'sheet-head' },
      el('h2', { className: 'sheet-title', text: titleText }),
      el('button', {
        type: 'button',
        className: 'ghost-icon-btn',
        'aria-label': '关闭',
        html: '<svg class="ico ico-sm" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
        onClick: closeSheet
      })
    ));
    const body = el('div', { className: 'sheet-body' });
    buildBodyFn(body);
    card.appendChild(body);
    const bd = $('sheetBackdrop');
    bd.setAttribute('aria-hidden', 'false');
    bd.classList.add('is-open');
  }

  function closeSheet() {
    if (state.activeSheet === 'kindle-auth' || state.kindleRemote.active || state.kindleRemote.starting) {
      stopKindleRemoteSession(true);
    }
    state.activeSheet = null;
    $('sheetCard').classList.remove('is-tall');
    const bd = $('sheetBackdrop');
    bd.classList.remove('is-open');
    bd.setAttribute('aria-hidden', 'true');
  }

  function stopKindleRemoteSession(notifyServer = true) {
    const kr = state.kindleRemote;
    const wasRunning = kr.active || kr.starting;
    if (kr.timer) {
      clearInterval(kr.timer);
      kr.timer = 0;
    }
    if (kr.lastBlobUrl) {
      try { URL.revokeObjectURL(kr.lastBlobUrl); } catch {}
      kr.lastBlobUrl = '';
    }
    kr.active = false;
    kr.starting = false;
    kr.inFlight = false;
    kr.lastSeq = 0;
    kr.focusedType = 'none';
    if (notifyServer && wasRunning) {
      fetch('/api/kindle/auth-remote/stop', {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true
      }).catch(() => {});
    }
  }

  // ── 抽屉 0：Kindle 授权（手机页内实时 Amazon 登录窗 + 备用 Cookie 粘贴）──────
  function openKindleAuthSheet() { renderKindleAuthSheet(); }

  function renderKindleAuthSheet() {
    let clearArmed = false;
    stopKindleRemoteSession(false);

    openSheet('kindle-auth', 'Kindle 传书授权', (body) => {
      const kst = (state.transfer && state.transfer.kindleStatus) || {};
      const ready = Boolean(state.transfer && state.transfer.kindleReady);
      const statusText = ready
        ? (kst.source === 'desktop' ? '已复用电脑端授权' : '已授权')
        : '未授权';

      const statusSpan = el('span', {
        style: { color: ready ? 'var(--sem-ok)' : 'var(--ink-faint)' },
        text: statusText
      });
      const logBox = el('div', { className: 'log-pre hidden' });
      const setLog = (t) => { logBox.textContent = t; logBox.classList.toggle('hidden', !t); };

      // 顶部状态 + 检测 / 清除
      const topSec = el('div', { className: 'sheet-sec' });
      topSec.appendChild(el('div', { className: 'sheet-sec-title' },
        el('span', { text: 'Amazon Send to Kindle' }),
        statusSpan
      ));

      const probeBtn = el('button', {
        type: 'button',
        className: 'btn-soft',
        style: { flex: '1', height: '32px', fontSize: '12.5px' },
        text: '检测状态',
        onClick: async () => {
          probeBtn.disabled = true;
          setLog('正在连接 amazon.com/sendtokindle 验证当前登录态…');
          try {
            const r = await apiFetch('/api/kindle/status?probe=1');
            if (r && r.transfer) state.transfer = r.transfer;
            renderTransferStage();
            if (r && r.authorized) {
              statusSpan.textContent = '已授权';
              statusSpan.style.color = 'var(--sem-ok)';
              setLog('当前 Amazon 会话有效，可以直接发书');
              showToast('Kindle 授权有效');
            } else {
              statusSpan.textContent = '未授权';
              statusSpan.style.color = 'var(--ink-faint)';
              setLog((r && r.error) || '授权已过期或未登录，请直接在下方登录 Amazon');
            }
          } catch (e) { setLog(e.message); }
          finally { probeBtn.disabled = false; }
        }
      });

      const clearBtn = el('button', {
        type: 'button',
        className: 'btn-soft is-danger',
        style: { height: '32px', fontSize: '12.5px' },
        text: '清除授权',
        onClick: async () => {
          if (!clearArmed) { clearArmed = true; clearBtn.textContent = '确认清除'; return; }
          try {
            stopKindleRemoteSession(true);
            const r = await apiFetch('/api/kindle/logout', { method: 'POST', json: {} });
            if (r && r.transfer) state.transfer = r.transfer;
            renderTransferStage();
            renderKindleAuthSheet();
            showToast('已清除 Kindle 授权');
          } catch (e) { setLog(e.message); }
        }
      });

      topSec.appendChild(el('div', { className: 'sheet-row' }, probeBtn, clearBtn));
      body.appendChild(topSec);

      // 主区域：手机页内交互 Amazon 登录窗
      const remoteSec = el('div', { className: 'sheet-sec' });
      const remoteWrap = el('div', { className: 'k-remote-wrap hidden' });
      const stage = el('div', { className: 'k-remote-stage' });
      const img = el('img', { className: 'k-remote-img', alt: 'Amazon 登录画面' });
      const overlay = el('div', { className: 'k-remote-overlay', text: '正在载入 Amazon 登录页…' });
      stage.append(img, overlay);

      const textInp = el('input', {
        className: 'field-input',
        type: 'text',
        placeholder: '点上方框后在此输入',
        autocomplete: 'off',
        autocorrect: 'off',
        autocapitalize: 'off',
        spellcheck: 'false'
      });

      const eyeBtn = el('button', {
        type: 'button',
        className: 'btn-pill hidden',
        style: { height: '34px', padding: '0 9px' },
        text: '显示',
        onClick: () => {
          state.kindleRemote.showSecret = !state.kindleRemote.showSecret;
          applyFocusedInputStyle(state.kindleRemote.focusedType);
        }
      });

      function applyFocusedInputStyle(ft, placeholderText) {
        const t = String(ft || 'none').toLowerCase();
        state.kindleRemote.focusedType = t;
        const isPwd = t === 'password';
        eyeBtn.classList.toggle('hidden', !isPwd);
        eyeBtn.textContent = state.kindleRemote.showSecret ? '隐藏' : '显示';
        const wantType = isPwd
          ? (state.kindleRemote.showSecret ? 'text' : 'password')
          : (t === 'email' ? 'email' : (t === 'tel' || t === 'number' ? 'tel' : 'text'));
        if (textInp.type !== wantType) textInp.type = wantType;
        if (placeholderText) {
          textInp.placeholder = placeholderText;
        } else if (isPwd) {
          textInp.placeholder = '输入 Amazon 密码';
        } else if (t === 'email') {
          textInp.placeholder = '输入 Amazon 邮箱或手机号';
        } else if (t === 'tel' || t === 'number') {
          textInp.placeholder = '输入验证码';
        } else {
          textInp.placeholder = '点上方框后在此输入';
        }
      }

      async function sendInputAction(payload) {
        if (!state.kindleRemote.active) return null;
        try {
          const r = await apiFetch('/api/kindle/auth-remote/input', { json: payload });
          if (r && r.focused && r.focused.isInput) {
            applyFocusedInputStyle(r.focused.type, r.focused.placeholder ? `输入：${r.focused.placeholder}` : '');
          }
          pollFrameOnce(true);
          return r;
        } catch (e) {
          setLog(e.message || '操作失败');
          return null;
        }
      }

      async function submitDockedText(pressEnter) {
        const val = textInp.value;
        if (!val && !pressEnter) return;
        textInp.value = '';
        if (val) {
          await sendInputAction({ action: 'text', text: val, submit: Boolean(pressEnter) });
        } else if (pressEnter) {
          await sendInputAction({ action: 'key', key: 'Enter' });
        }
      }

      textInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitDockedText(true);
        }
      });

      const fillBtn = el('button', {
        type: 'button',
        className: 'btn-soft',
        style: { height: '38px', padding: '0 11px', fontSize: '12.5px' },
        text: '填入',
        onClick: () => submitDockedText(false)
      });

      const goBtn = el('button', {
        type: 'button',
        className: 'btn-primary',
        style: { height: '38px', padding: '0 13px', fontSize: '12.5px' },
        text: '提交',
        onClick: () => submitDockedText(true)
      });

      const inputBar = el('div', { className: 'k-input-bar' }, textInp, eyeBtn, fillBtn, goBtn);

      // 画面点击与滑动手势映射
      let ptrStart = null;
      stage.addEventListener('pointerdown', (e) => {
        if (!state.kindleRemote.active) return;
        ptrStart = { x: e.clientX, y: e.clientY, t: Date.now() };
      });
      stage.addEventListener('pointerup', async (e) => {
        if (!ptrStart || !state.kindleRemote.active) return;
        const dx = e.clientX - ptrStart.x;
        const dy = e.clientY - ptrStart.y;
        ptrStart = null;

        if (Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx)) {
          await sendInputAction({ action: 'scroll', dy: Math.round(-dy * 1.4) });
          return;
        }
        const rect = stage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const vx = Math.round(relX * (state.kindleRemote.viewW || 390));
        const vy = Math.round(relY * (state.kindleRemote.viewH || 580));

        const dot = el('span', {
          className: 'k-tap-dot',
          style: { left: `${(relX * 100).toFixed(2)}%`, top: `${(relY * 100).toFixed(2)}%` }
        });
        stage.appendChild(dot);
        setTimeout(() => dot.remove(), 440);

        const r = await sendInputAction({ action: 'tap', x: vx, y: vy });
        if (r && r.focused && r.focused.isInput) {
          try { textInp.focus(); } catch {}
        }
      });
      stage.addEventListener('pointercancel', () => { ptrStart = null; });

      const toolsRow = el('div', { className: 'k-remote-tools' },
        el('button', { type: 'button', className: 'k-tool-btn', text: '退格', onClick: () => sendInputAction({ action: 'key', key: 'Backspace' }) }),
        el('button', { type: 'button', className: 'k-tool-btn', text: '清空', onClick: () => sendInputAction({ action: 'key', key: 'Clear' }) }),
        el('button', { type: 'button', className: 'k-tool-btn', text: '上滑', onClick: () => sendInputAction({ action: 'scroll', dy: -220 }) }),
        el('button', { type: 'button', className: 'k-tool-btn', text: '下滑', onClick: () => sendInputAction({ action: 'scroll', dy: 220 }) }),
        el('button', { type: 'button', className: 'k-tool-btn', text: '后退', onClick: () => sendInputAction({ action: 'back' }) }),
        el('button', { type: 'button', className: 'k-tool-btn', text: '刷新', onClick: () => sendInputAction({ action: 'reload' }) })
      );

      const confirmBtn = el('button', {
        type: 'button',
        className: 'btn-soft',
        style: { width: '100%', height: '34px', fontSize: '12.5px' },
        text: '我已在上方完成登录，保存授权',
        onClick: async () => {
          confirmBtn.disabled = true;
          confirmBtn.textContent = '正在读取登录凭证…';
          setLog('');
          try {
            const r = await apiFetch('/api/kindle/auth-remote/confirm', { method: 'POST', json: {} });
            if (r && r.transfer) state.transfer = r.transfer;
            renderTransferStage();
            if (r && r.ok) {
              stopKindleRemoteSession(false);
              closeSheet();
              showToast('Kindle 授权成功，现在可以直接发书了');
            } else {
              setLog((r && r.error) || '暂未检测到登录凭证，请确认已登录 Amazon');
            }
          } catch (e) {
            setLog(e.message || '保存失败');
          } finally {
            confirmBtn.disabled = false;
            confirmBtn.textContent = '我已在上方完成登录，保存授权';
          }
        }
      });

      remoteWrap.append(stage, inputBar, toolsRow, confirmBtn);

      async function pollFrameOnce(forceNow = false) {
        const kr = state.kindleRemote;
        if (!kr.active || state.activeSheet !== 'kindle-auth') return;
        if (kr.inFlight && !forceNow) return;
        kr.inFlight = true;
        try {
          const resp = await fetch(`/api/kindle/auth-remote/frame?t=${Date.now()}`, {
            credentials: 'same-origin',
            cache: 'no-store'
          });
          if (resp.status === 401) {
            stopKindleRemoteSession(false);
            showAuthGate();
            return;
          }
          const st = resp.headers.get('X-Auth-State') || 'closed';
          const seq = parseInt(resp.headers.get('X-Frame-Seq') || '0', 10) || 0;
          const vw = parseInt(resp.headers.get('X-View-Width') || '390', 10) || 390;
          const vh = parseInt(resp.headers.get('X-View-Height') || '580', 10) || 580;
          const ft = resp.headers.get('X-Focused-Type') || 'none';
          kr.viewW = vw;
          kr.viewH = vh;
          stage.style.aspectRatio = `${vw} / ${vh}`;

          if (ft && ft !== 'none' && ft !== kr.focusedType && document.activeElement !== textInp) {
            applyFocusedInputStyle(ft);
          }

          if (st === 'authorized') {
            stopKindleRemoteSession(false);
            try {
              const s = await apiFetch('/api/kindle/status');
              if (s && s.kindleStatus) state.transfer = s;
            } catch {}
            renderTransferStage();
            closeSheet();
            showToast('Kindle 授权成功，现在可以直接发书了');
            return;
          }
          if (st === 'closed') {
            stopKindleRemoteSession(false);
            overlay.textContent = '登录会话已超时关闭，请点下方重新打开';
            overlay.classList.remove('hidden');
            startBtn.classList.remove('hidden');
            startBtn.disabled = false;
            startBtn.textContent = '重新打开 Amazon 登录页';
            return;
          }
          if (resp.status === 200 && seq !== kr.lastSeq) {
            const blob = await resp.blob();
            if (!kr.active) return;
            const nextUrl = URL.createObjectURL(blob);
            const prevUrl = kr.lastBlobUrl;
            kr.lastBlobUrl = nextUrl;
            kr.lastSeq = seq;
            img.src = nextUrl;
            overlay.classList.add('hidden');
            if (prevUrl) {
              setTimeout(() => { try { URL.revokeObjectURL(prevUrl); } catch {} }, 300);
            }
          }
        } catch (e) {
          // 忽略单帧网络波动
        } finally {
          kr.inFlight = false;
        }
      }

      async function startRemoteSession() {
        const kr = state.kindleRemote;
        if (kr.starting || kr.active) return;
        kr.starting = true;
        kr.showSecret = false;
        startBtn.disabled = true;
        startBtn.textContent = '正在启动 Amazon 登录页…';
        remoteWrap.classList.remove('hidden');
        overlay.textContent = '正在连接 Amazon，首次加载约 2–4 秒…';
        overlay.classList.remove('hidden');
        setLog('');
        try {
          const r = await apiFetch('/api/kindle/auth-remote/start', { method: 'POST', json: {} });
          if (state.activeSheet !== 'kindle-auth') {
            stopKindleRemoteSession(true);
            return;
          }
          if (r && r.transfer) state.transfer = r.transfer;
          kr.starting = false;
          kr.active = true;
          kr.viewW = r.width || 390;
          kr.viewH = r.height || 580;
          stage.style.aspectRatio = `${kr.viewW} / ${kr.viewH}`;
          startBtn.classList.add('hidden');
          statusSpan.textContent = '登录中（完成后自动保存）';
          statusSpan.style.color = 'var(--sem-warn)';
          await pollFrameOnce(true);
          kr.timer = setInterval(() => pollFrameOnce(false), 550);
        } catch (e) {
          kr.starting = false;
          kr.active = false;
          remoteWrap.classList.add('hidden');
          startBtn.classList.remove('hidden');
          startBtn.disabled = false;
          startBtn.textContent = '重试打开 Amazon 登录页';
          setLog(e.message || '启动 Amazon 登录页失败（可开启设置中的加速节点后重试）');
        }
      }

      const startBtn = el('button', {
        type: 'button',
        className: 'btn-primary',
        style: { width: '100%', height: '38px' },
        text: ready ? '在手机内重新登录 Amazon' : '在手机内打开 Amazon 登录页',
        onClick: startRemoteSession
      });

      remoteSec.appendChild(el('div', { className: 'sheet-sec-title' },
        el('span', { text: '手机页内直接登录 Amazon' })
      ));
      remoteSec.appendChild(el('div', { className: 'row-sub', style: { whiteSpace: 'normal', lineHeight: '1.45' }, text: '点击画面操作，需要填邮箱/密码/验证码时用下方输入栏提交，登录成功后自动保存并关闭。' }));
      remoteSec.append(startBtn, remoteWrap);
      body.appendChild(remoteSec);

      // 备用方式：粘贴 Amazon Cookie
      const ckSec = el('div', { className: 'sheet-sec' });
      const ckInp = el('textarea', {
        className: 'field-textarea',
        style: { minHeight: '80px' },
        placeholder: '粘贴从浏览器导出的 amazon.com Cookie（支持 Cookie-Editor JSON、Netscape cookies.txt 或 Cookie 请求头）'
      });
      const ckBtn = el('button', {
        type: 'button',
        className: 'btn-soft',
        style: { width: '100%', height: '36px' },
        text: '验证并保存 Cookie',
        onClick: async () => {
          const val = ckInp.value.trim();
          if (!val) { setLog('请先粘贴 Amazon Cookie'); return; }
          ckBtn.disabled = true;
          setLog('正在在线验证 Amazon Cookie 有效性…');
          try {
            const r = await apiFetch('/api/kindle/auth-cookies', { json: { cookieText: val } });
            if (r && r.transfer) state.transfer = r.transfer;
            renderTransferStage();
            if (r && r.ok) {
              stopKindleRemoteSession(true);
              closeSheet();
              showToast('Kindle Cookie 授权成功');
            } else {
              setLog((r && r.error) || 'Cookie 验证未通过');
            }
          } catch (e) { setLog(e.message || '验证失败'); }
          finally { ckBtn.disabled = false; }
        }
      });
      ckSec.appendChild(el('details', { className: 'fold-box', open: kst.hasBrowser === false },
        el('summary', {}, el('span', { text: '备用：粘贴 Amazon Cookie 授权' }), el('span', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: '展开' })),
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' } }, ckInp, ckBtn)
      ));
      body.appendChild(ckSec);
      body.appendChild(logBox);

      // 未授权且宿主机有 Chrome 时，打开弹窗直接自动载入 Amazon 登录页
      if (!ready && kst.hasBrowser !== false) {
        startRemoteSession();
      }
    });
  }

  // ── 抽屉 1：设置与账号 ──────────────────────────────────────────────────────
  function openSettingsSheet() { renderSettingsSheet(); }

  function renderSettingsSheet() {
    let logoutArmed = false;
    openSheet('settings', '设置与账号', (body) => {
      const z = state.zlib || {};
      const p = state.proxy || {};

      // Z-Library
      const zSec = el('div', { className: 'sheet-sec' });
      const zInfoText = z.loggedIn
        ? `${z.name || z.maskedEmail || '已登录'}${z.quotaKnown && typeof z.dailyRemaining === 'number' ? ` · 今日余 ${z.dailyRemaining}/${z.dailyAllowed || 10}` : ''}`
        : '尚未登录';
      zSec.appendChild(el('div', { className: 'sheet-sec-title' },
        el('span', { text: 'Z-Library 精校源账号' }),
        el('span', { style: { color: z.loggedIn ? 'var(--sem-ok)' : 'var(--ink-faint)' }, text: zInfoText })
      ));

      const emailInp = el('input', { className: 'field-input', type: 'email', placeholder: 'Z-Library 邮箱', autocomplete: 'username' });
      const passInp = el('input', { className: 'field-input', type: 'password', placeholder: '密码（仅签发会话不落盘）', autocomplete: 'current-password' });
      const domainInp = el('input', { className: 'field-input', type: 'url', placeholder: '镜像域名（可留空自动优选）', value: z.domain || '' });
      const cookieInp = el('textarea', { className: 'field-textarea', placeholder: '可选：粘贴 Netscape cookies.txt 免填密码' });
      const domainChips = el('div', { className: 'sheet-row-wrap' });
      const logBox = el('div', { className: 'log-pre hidden' });
      const setLog = (t) => { logBox.textContent = t; logBox.classList.toggle('hidden', !t); };

      const loginForm = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        emailInp,
        passInp,
        el('details', { className: 'fold-box' },
          el('summary', {}, el('span', { text: '高级：镜像测速与 Cookie 导入' }), el('span', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: '展开' })),
          el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' } },
            el('div', { className: 'sheet-row' },
              domainInp,
              el('button', {
                type: 'button',
                className: 'btn-soft',
                text: '测速',
                onClick: async () => {
                  setLog('测速可用镜像中…');
                  try {
                    const r = await apiFetch('/api/zlib/doctor', { method: 'POST', json: {} });
                    clearEl(domainChips);
                    if (r.ok && r.domains && r.domains.length) {
                      for (const item of r.domains.slice(0, 5)) {
                        domainChips.appendChild(el('button', { type: 'button', className: 'btn-pill', text: item.domain, onClick: () => { domainInp.value = item.domain; } }));
                      }
                      if (!domainInp.value && r.recommended) domainInp.value = r.recommended;
                      setLog(`测通 ${r.domains.length} 个镜像`);
                    } else setLog(r.error || '未测到直连可用镜像，可开启节点后重试');
                  } catch (e) { setLog(e.message); }
                }
              })
            ),
            domainChips,
            cookieInp
          )
        )
      );

      const loginBtn = el('button', {
        type: 'button',
        className: 'btn-primary',
        style: { flex: '1', height: '36px' },
        text: z.loggedIn ? '保存并切换登录' : '登录并保存',
        onClick: async () => {
          if (!cookieInp.value.trim() && (!emailInp.value.trim() || !passInp.value)) {
            setLog('请填邮箱和密码，或在高级中粘贴 Cookie');
            return;
          }
          loginBtn.disabled = true;
          setLog('正在登录 Z-Library…');
          try {
            const r = await apiFetch('/api/zlib/login', {
              json: { email: emailInp.value.trim(), password: passInp.value, domain: domainInp.value.trim(), cookieText: cookieInp.value.trim() }
            });
            if (r.ok) {
              state.zlib = r.status || { installed: true, loggedIn: true };
              renderTopStatus();
              renderDownloadStage();
              showToast('Z-Library 登录成功');
              renderSettingsSheet();
            } else setLog(r.error || '登录失败');
          } catch (e) { setLog(e.message); }
          finally { loginBtn.disabled = false; }
        }
      });

      const refreshBtn = el('button', {
        type: 'button',
        className: 'btn-soft',
        style: z.loggedIn ? { flex: '1' } : {},
        text: '刷新配额',
        onClick: async () => {
          setLog('刷新中…');
          try {
            state.zlib = await apiFetch('/api/zlib/status?force=1');
            renderTopStatus();
            renderDownloadStage();
            renderSettingsSheet();
            showToast('已刷新');
          } catch (e) { setLog(e.message); }
        }
      });

      if (z.loggedIn) {
        const outBtn = el('button', {
          type: 'button',
          className: 'btn-soft is-danger',
          text: '退出账号',
          onClick: async () => {
            if (!logoutArmed) { logoutArmed = true; outBtn.textContent = '确认退出'; return; }
            try {
              const r = await apiFetch('/api/zlib/logout', { method: 'POST', json: {} });
              state.zlib = r.status || { installed: true, loggedIn: false };
              renderTopStatus();
              renderDownloadStage();
              renderSettingsSheet();
            } catch (e) { setLog(e.message); }
          }
        });
        zSec.appendChild(el('div', { className: 'sheet-row' }, refreshBtn, outBtn));
        zSec.appendChild(el('details', { className: 'fold-box' },
          el('summary', {}, el('span', { text: '切换账号 / 镜像设置' }), el('span', { style: { fontSize: '12px', color: 'var(--ink-faint)' }, text: '展开' })),
          el('div', { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } }, loginForm, loginBtn)
        ));
      } else {
        zSec.append(loginForm, el('div', { className: 'sheet-row' }, loginBtn, refreshBtn));
      }
      zSec.appendChild(logBox);
      body.appendChild(zSec);

      // Kindle 传书授权快捷入口
      const kst = (state.transfer && state.transfer.kindleStatus) || {};
      const kReady = Boolean(state.transfer && state.transfer.kindleReady);
      const kSec = el('div', { className: 'sheet-sec' });
      kSec.appendChild(el('div', { className: 'sheet-row', style: { justifyContent: 'space-between' } },
        el('div', {},
          el('div', { style: { fontSize: '14px', fontWeight: '640' }, text: 'Kindle 传书授权' }),
          el('div', { className: 'row-sub', text: kReady ? (kst.source === 'desktop' ? '已复用电脑端授权' : '已授权 · 独立会话') : '未授权或已过期' })
        ),
        el('button', {
          type: 'button',
          className: kReady ? 'btn-soft' : 'btn-primary',
          style: { height: '32px', padding: '0 14px', fontSize: '12.5px' },
          text: kReady ? '管理授权' : '去授权',
          onClick: openKindleAuthSheet
        })
      ));
      body.appendChild(kSec);

      // 内置加速节点
      const pSec = el('div', { className: 'sheet-sec' });
      const pLabel = p.enabled ? `已开启${p.activeRegion ? ' · ' + p.activeRegion : ''}` : '已关闭（直连）';
      pSec.appendChild(el('div', { className: 'sheet-row', style: { justifyContent: 'space-between' } },
        el('div', {},
          el('div', { style: { fontSize: '14px', fontWeight: '640' }, text: '内置加速节点' }),
          el('div', { className: 'row-sub', text: pLabel })
        ),
        el('button', {
          type: 'button',
          className: p.enabled ? 'btn-primary' : 'btn-soft',
          style: { height: '32px', padding: '0 14px', fontSize: '12.5px' },
          text: p.enabled ? '关闭节点' : '开启节点',
          onClick: async () => {
            try {
              const r = await apiFetch('/api/proxy/toggle', { json: { enabled: !p.enabled } });
              if (r && r.status) {
                state.proxy = r.status;
                showToast(r.status.enabled ? '已开启节点' : '已关闭节点');
                renderSettingsSheet();
              }
            } catch (e) { showToast(e.message); }
          }
        })
      ));
      body.appendChild(pSec);

      // 2x2 配色
      const tSec = el('div', { className: 'sheet-sec' });
      tSec.appendChild(el('div', { className: 'sheet-sec-title' }, el('span', { text: '配色' })));
      const grid = el('div', { className: 'palette-grid' });
      for (const pal of Object.values(PALETTES)) {
        grid.appendChild(el('button', {
          type: 'button',
          className: 'palette-opt' + (state.themeId === pal.id ? ' is-active' : ''),
          onClick: () => { applyTheme(pal.id); renderSettingsSheet(); }
        },
          el('span', { className: 'swatch', style: { background: pal.main } }),
          el('span', { text: pal.name })
        ));
      }
      tSec.appendChild(grid);
      body.appendChild(tSec);

      // 锁定退出
      body.appendChild(el('div', { className: 'sheet-sec' },
        el('button', {
          type: 'button',
          className: 'btn-soft is-danger',
          style: { width: '100%' },
          text: '锁定并退出当前设备',
          onClick: async () => {
            await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
            showAuthGate();
            showToast('已锁定');
          }
        })
      ));
    });
  }

  // ── 抽屉 2：任务进度记录 ────────────────────────────────────────────────────
  function openTasksSheet() { renderTasksSheet(); }

  function renderTasksSheet() {
    openSheet('tasks', '进度记录', (body) => {
      if (!state.tasks.length) {
        body.appendChild(el('div', { className: 'calm-empty', style: { padding: '24px 10px' }, text: '暂无下载或传输记录' }));
        return;
      }
      const card = el('div', { className: 'rows-card' });
      for (const t of state.tasks.slice(0, 15)) {
        const right = el('div', { className: 'row-right' });
        if (t.status === 'running') {
          right.appendChild(el('button', { type: 'button', className: 'btn-pill', text: '取消', onClick: () => apiFetch('/api/tasks/cancel', { json: { taskId: t.id } }).catch(() => {}) }));
        } else if (t.status === 'done' && t.result) {
          if (t.result.mode === 'epub' && t.result.bookId) {
            right.appendChild(el('button', { type: 'button', className: 'row-act-btn', text: '去传输', onClick: () => { state.selectedBookId = t.result.bookId; closeSheet(); switchTab('transfer'); } }));
          } else if (t.result.mode === 'draft' && t.result.draftId) {
            right.appendChild(el('button', { type: 'button', className: 'row-act-btn', text: '去制作', onClick: () => { closeSheet(); loadDraftIntoMake(t.result.draftId, true); } }));
          } else {
            right.appendChild(el('span', { className: 'mini-tag', text: '完成' }));
          }
        } else {
          right.appendChild(el('span', { className: 'mini-tag', text: t.status === 'cancelled' ? '已取消' : '失败' }));
        }
        const subText = t.error || `${t.stepText || ''}${t.updatedAt ? ' · ' + formatTime(t.updatedAt) : ''}`;
        card.appendChild(el('div', { className: 'list-row' },
          el('div', { className: 'row-main' },
            el('div', { className: 'row-title', text: t.title || '任务' }),
            el('div', { className: 'row-sub', text: subText })
          ),
          right
        ));
      }
      body.appendChild(card);
    });
  }

  // ── 抽屉 3：轻小说分卷（折叠收纳） ──────────────────────────────────────────
  function openLinovelibSheet(presetQuery = '') {
    openSheet('linovelib', '哔哩轻小说分卷', (body) => {
      const inp = el('input', { className: 'field-input', type: 'search', placeholder: '书名、书号或链接', value: presetQuery });
      const resBox = el('div', { className: 'sheet-sec' });

      const renderVols = () => {
        clearEl(resBox);
        if (!state.lnInfo || !Array.isArray(state.lnInfo.volumes)) return;
        resBox.appendChild(el('div', { className: 'row-sub', text: `《${state.lnInfo.title}》 · 共 ${state.lnInfo.volumes.length} 卷` }));
        const chips = el('div', { className: 'vol-chips' });
        state.lnInfo.volumes.forEach((v, idx) => {
          const num = idx + 1;
          const b = el('button', {
            type: 'button',
            className: 'btn-pill' + (state.lnSelectedVols.has(num) ? ' is-active' : ''),
            text: `${num}. ${v.name || '第' + num + '卷'}`,
            onClick: () => {
              if (state.lnSelectedVols.has(num)) state.lnSelectedVols.delete(num);
              else state.lnSelectedVols.add(num);
              b.classList.toggle('is-active', state.lnSelectedVols.has(num));
            }
          });
          chips.appendChild(b);
        });
        resBox.appendChild(chips);
        resBox.appendChild(el('div', { className: 'sheet-row' },
          el('button', {
            type: 'button',
            className: 'btn-soft',
            text: '全选/反选',
            onClick: () => {
              const total = state.lnInfo.volumes.length;
              if (state.lnSelectedVols.size === total) state.lnSelectedVols.clear();
              else { state.lnSelectedVols.clear(); for (let i = 1; i <= total; i++) state.lnSelectedVols.add(i); }
              renderVols();
            }
          }),
          el('button', {
            type: 'button',
            className: 'btn-primary',
            style: { flex: '1', height: '36px' },
            text: '下载分卷进传输',
            onClick: async () => {
              const vols = Array.from(state.lnSelectedVols).sort((a, b) => a - b);
              if (!vols.length) { showToast('请至少选 1 卷'); return; }
              try {
                const r = await apiFetch('/api/linovelib/download', { json: { novelId: state.lnInfo.id, vols, title: state.lnInfo.title } });
                if (r && r.task) { upsertTask(r.task); showToast('已开始抓取分卷'); closeSheet(); }
              } catch (e) { showToast(e.message); }
            }
          })
        ));
      };

      const doLookup = async () => {
        const q = inp.value.trim();
        if (!q) return;
        lookupBtn.disabled = true;
        lookupBtn.textContent = '查询中…';
        try {
          const r = await apiFetch('/api/linovelib/info', { json: { query: q } });
          if (!r || !r.success || !r.volumes || !r.volumes.length) {
            showToast((r && r.error) || '未查到分卷，可开启节点后重试');
            return;
          }
          state.lnInfo = r;
          state.lnSelectedVols = new Set([1]);
          renderVols();
        } catch (e) { showToast(e.message); }
        finally { lookupBtn.disabled = false; lookupBtn.textContent = '查询'; }
      };

      const lookupBtn = el('button', { type: 'button', className: 'btn-primary', style: { height: '40px' }, text: '查询', onClick: doLookup });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doLookup(); } });
      body.append(el('div', { className: 'sheet-row' }, inp, lookupBtn), resBox);
      if (state.lnInfo && !presetQuery) renderVols();
      if (presetQuery) doLookup();
    });
  }

  // ── 事件绑定 ────────────────────────────────────────────────────────────────
  function bindEvents() {
    $('pinInput').addEventListener('input', () => {
      const digits = $('pinInput').value.replace(/\D/g, '').slice(0, 6);
      $('pinInput').value = digits;
      if (digits.length === 6) $('authForm').requestSubmit();
    });

    $('authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = $('pinInput').value.trim();
      if (pin.length < 4) return;
      $('btnPinSubmit').disabled = true;
      $('authErr').textContent = '';
      try {
        const r = await apiFetch('/api/auth/login', { json: { pin } });
        if (r && r.ok) await enterApp();
        else { $('authErr').textContent = (r && r.error) || 'PIN 不正确'; $('pinInput').value = ''; }
      } catch (err) {
        $('authErr').textContent = err.message || 'PIN 不正确';
        $('pinInput').value = '';
      } finally { $('btnPinSubmit').disabled = false; }
    });

    $('btnZlibBadge').addEventListener('click', openSettingsSheet);
    $('btnOpenTasks').addEventListener('click', openTasksSheet);
    $('btnOpenSettings').addEventListener('click', openSettingsSheet);
    $('btnThemeToggle').addEventListener('click', () => {
      const cur = PALETTES[state.themeId] || PALETTES.U02;
      applyTheme(cur.group === 'dark' ? state.lastLightTheme : state.lastDarkTheme);
    });

    document.querySelectorAll('.nav-tab').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.nav));
    });

    $('btnSearch').addEventListener('click', () => triggerSearch());
    $('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); triggerSearch(); } });
    $('btnOpenLn').addEventListener('click', () => openLinovelibSheet(''));
    $('btnAfterMode').addEventListener('click', () => {
      state.afterMode = state.afterMode === 'auto' ? 'studio' : 'auto';
      const btn = $('btnAfterMode');
      btn.textContent = state.afterMode === 'auto' ? '一步成书' : '送入制作';
      btn.classList.toggle('is-studio', state.afterMode === 'studio');
      if (!state.activeQuery) renderDownloadStage();
    });

    $('sheetBackdrop').addEventListener('click', (e) => { if (e.target === $('sheetBackdrop')) closeSheet(); });

    // 上传 TXT → 制作页
    $('globalTxtFile').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      showToast(`正在上传 ${file.name}…`, 4000);
      try {
        const resp = await fetch('/api/studio/upload-txt', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'X-File-Name': encodeURIComponent(file.name) },
          body: file
        });
        if (resp.status === 401) { showAuthGate(); return; }
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || '上传失败');
        state.draft = data.draft;
        renderMakeStage();
        showToast(`已载入《${data.draft.title}》`);
      } catch (err) { showToast(err.message || '上传失败'); }
    });

    // 上传本地封面
    $('globalCoverFile').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file || !state.draft) return;
      const reader = new FileReader();
      reader.onload = () => {
        state.draft.coverDataUri = String(reader.result || '');
        renderMakeStage();
        showToast('已更新封面');
      };
      reader.readAsDataURL(file);
    });

    // 上传本地 EPUB → 传输页
    $('globalEpubFile').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      showToast(`正在载入 ${file.name}…`, 4000);
      try {
        const resp = await fetch('/api/transfer/upload-epub', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'X-File-Name': encodeURIComponent(file.name) },
          body: file
        });
        if (resp.status === 401) { showAuthGate(); return; }
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || '载入失败');
        state.readyBooks = data.books || [];
        state.selectedBookId = data.bookId || '';
        syncSelectedBook();
        renderTransferStage();
        showToast(`已就绪《${data.fileName}》`);
      } catch (err) { showToast(err.message || '载入失败'); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.authenticated) {
        if (!state.eventSource || state.eventSource.readyState === EventSource.CLOSED) {
          connectEventSource();
        }
      }
    });

    window.addEventListener('pagehide', () => {
      if (state.kindleRemote.active || state.kindleRemote.starting) {
        stopKindleRemoteSession(true);
      }
    });
  }

  async function boot() {
    applyTheme(state.themeId);
    bindEvents();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    try {
      const st = await apiFetch('/api/auth/status');
      if (st && st.authenticated) {
        await enterApp();
        return;
      }
    } catch {}
    showAuthGate();
  }

  boot();
})();
