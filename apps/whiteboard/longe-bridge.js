// Longe Worker Bridge for Bundled Whiteboard (ai.longe.whiteboard)
// Keeps every page <-> worker JSON message strictly under 64 KiB via chunking,
// replaces opaque-origin blocked localStorage/IndexedDB/confirm/prompt APIs,
// and stores images/assets as data: URLs compatible with Longe's strict CSP.
(() => {
  const CHUNK_CHARS = 30 * 1024;
  const memStore = Object.create(null);
  let prefsSaveTimer = null;
  let saveQueue = Promise.resolve();
  let currentRevision = 0;
  let boardsList = [];
  let activeBoardId = 'wb-default';
  let isWorkerAvailable = () => !!(window.Longe && typeof window.Longe.worker === 'function' && !window.Longe.checking);

  // Theme sync with Longe shell
  function applyLongeTheme(theme) {
    if (!theme) return;
    document.documentElement.dataset.theme = theme;
  }
  applyLongeTheme(window.Longe?.theme || 'light');
  window.addEventListener('longe:workspace', ({ detail }) => {
    if (detail?.preferences?.theme) applyLongeTheme(detail.preferences.theme);
  });

  // Safe key-value store backed by memory + Longe Worker prefs
  window.wbStoreGet = function(key) {
    return Object.prototype.hasOwnProperty.call(memStore, key) ? memStore[key] : null;
  };
  window.wbStoreSet = function(key, val) {
    memStore[key] = String(val);
    schedulePrefsSave();
  };
  window.wbStoreRemove = function(key) {
    delete memStore[key];
    schedulePrefsSave();
  };

  function collectSerializablePrefs() {
    const out = {};
    for (const k of Object.keys(memStore)) {
      if (k.startsWith('wb_pref_')) out[k] = memStore[k];
    }
    return out;
  }

  function schedulePrefsSave() {
    if (!isWorkerAvailable()) return;
    clearTimeout(prefsSaveTimer);
    prefsSaveTimer = setTimeout(() => {
      const prefs = collectSerializablePrefs();
      enqueue(() => callWorker('savePrefs', { prefs })).catch(() => {});
    }, 400);
  }

  function enqueue(fn) {
    const next = saveQueue.then(fn, fn);
    saveQueue = next.catch(() => {});
    return next;
  }

  async function callWorker(op, input = {}) {
    if (!isWorkerAvailable()) throw new Error('WORKER_UNAVAILABLE');
    const res = await window.Longe.worker(op, input);
    if (res && res.refused) {
      const err = new Error(res.detail || res.refused);
      err.code = res.refused;
      throw err;
    }
    if (res && typeof res.revision === 'number') currentRevision = res.revision;
    return res;
  }

  async function fetchState() {
    const res = await callWorker('state', {});
    boardsList = Array.isArray(res.boards) ? res.boards : [];
    activeBoardId = res.activeBoardId || (boardsList[0]?.id ?? 'wb-default');
    if (res.prefs && typeof res.prefs === 'object') {
      for (const [k, v] of Object.entries(res.prefs)) {
        if (typeof v === 'string') memStore[k] = v;
      }
    }
    return { revision: currentRevision, boards: boardsList, activeBoardId, prefs: res.prefs || {} };
  }

  async function readBoardRaw(boardId) {
    const targetId = boardId || activeBoardId;
    let offset = 0;
    let chunks = [];
    let meta = null;
    while (true) {
      const res = await callWorker('readBoard', { boardId: targetId, offset });
      if (res.board) meta = res.board;
      if (res.chunk) chunks.push(res.chunk);
      if (res.next == null) break;
      offset = res.next;
    }
    const text = chunks.join('');
    let parsed = { frames: [], cards: [], edges: [] };
    try {
      const obj = JSON.parse(text);
      if (obj && Array.isArray(obj.cards)) {
        parsed = { frames: obj.frames || [], cards: obj.cards || [], edges: obj.edges || [] };
      }
    } catch {}
    return { board: meta, state: parsed };
  }

  async function saveBoardRaw(boardId, jsonText, { name = null, backup = false } = {}) {
    return enqueue(async () => {
      const targetId = boardId || activeBoardId;
      const total = jsonText.length;
      if (total <= CHUNK_CHARS) {
        const input = {
          boardId: targetId,
          chunk: jsonText,
          offset: 0,
          total,
          commit: true,
          backup: !!backup
        };
        if (name) input.name = name;
        const res = await callWorker('saveBoard', input);
        if (res.board) upsertBoardMeta(res.board);
        return res;
      }
      let uploadId = null;
      let offset = 0;
      let lastRes = null;
      while (offset < total) {
        const end = Math.min(total, offset + CHUNK_CHARS);
        const chunk = jsonText.slice(offset, end);
        const commit = end >= total;
        const input = {
          boardId: targetId,
          chunk,
          offset,
          total,
          commit,
          backup: commit && !!backup
        };
        if (uploadId) input.uploadId = uploadId;
        if (commit && name) input.name = name;
        lastRes = await callWorker('saveBoard', input);
        if (lastRes.uploadId) uploadId = lastRes.uploadId;
        offset = end;
      }
      if (lastRes && lastRes.board) upsertBoardMeta(lastRes.board);
      return lastRes;
    });
  }

  function upsertBoardMeta(meta) {
    if (!meta || !meta.id) return;
    const idx = boardsList.findIndex(b => b.id === meta.id);
    if (idx >= 0) boardsList[idx] = meta;
    else boardsList.push(meta);
  }

  async function createBoard(name) {
    return enqueue(async () => {
      const res = await callWorker('createBoard', { name });
      if (res.board) {
        upsertBoardMeta(res.board);
        activeBoardId = res.board.id;
      }
      return res.board;
    });
  }

  async function renameBoard(boardId, name) {
    return enqueue(async () => {
      const res = await callWorker('renameBoard', { boardId, name });
      if (res.board) upsertBoardMeta(res.board);
      return res.board;
    });
  }

  async function deleteBoard(boardId) {
    return enqueue(async () => {
      const res = await callWorker('deleteBoard', { boardId });
      boardsList = boardsList.filter(b => b.id !== boardId);
      activeBoardId = res.activeBoardId || (boardsList[0]?.id ?? 'wb-default');
      return activeBoardId;
    });
  }

  async function setActiveBoard(boardId) {
    return enqueue(async () => {
      const res = await callWorker('setActive', { boardId });
      activeBoardId = res.activeBoardId || boardId;
      return activeBoardId;
    });
  }

  function splitDataUrl(dataUrl) {
    const str = String(dataUrl || '');
    const comma = str.indexOf(',');
    if (comma < 0) return { mime: 'application/octet-stream', base64: '' };
    const head = str.slice(0, comma);
    const m = head.match(/^data:([^;]+);base64$/i);
    return { mime: m ? m[1] : 'application/octet-stream', base64: str.slice(comma + 1) };
  }

  async function saveAssetFromDataUrl(assetKey, dataUrl) {
    const { mime, base64 } = splitDataUrl(dataUrl);
    if (!base64) return null;
    return enqueue(async () => {
      const total = base64.length;
      if (total <= CHUNK_CHARS) {
        return await callWorker('saveAsset', {
          assetKey, mime, chunk: base64, offset: 0, total, commit: true
        });
      }
      let uploadId = null;
      let offset = 0;
      let lastRes = null;
      while (offset < total) {
        const end = Math.min(total, offset + CHUNK_CHARS);
        const chunk = base64.slice(offset, end);
        const commit = end >= total;
        const input = { assetKey, mime, chunk, offset, total, commit };
        if (uploadId) input.uploadId = uploadId;
        lastRes = await callWorker('saveAsset', input);
        if (lastRes.uploadId) uploadId = lastRes.uploadId;
        offset = end;
      }
      return lastRes;
    });
  }

  async function loadAssetDataUrl(assetKey) {
    let offset = 0;
    let mime = 'application/octet-stream';
    const chunks = [];
    while (true) {
      const res = await callWorker('readAsset', { assetKey, offset });
      if (res.mime) mime = res.mime;
      if (res.chunk) chunks.push(res.chunk);
      if (res.next == null) break;
      offset = res.next;
    }
    return `data:${mime};base64,${chunks.join('')}`;
  }

  // Non-blocking in-page confirm & prompt (native alert/confirm/prompt are blocked in sandboxed iframe)
  function ensureDialogEl() {
    let dlg = document.getElementById('longeWbDialogBackdrop');
    if (dlg) return dlg;
    dlg = document.createElement('div');
    dlg.id = 'longeWbDialogBackdrop';
    dlg.className = 'backdrop hidden';
    dlg.style.zIndex = '9999';
    dlg.innerHTML = `
      <div class="modal" style="max-width:420px;">
        <div class="modal-hd">
          <strong id="longeWbDialogTitle" style="font-size:15px;">确认操作</strong>
          <button type="button" id="longeWbDialogClose" class="tbtn" style="padding:3px 8px;">✕</button>
        </div>
        <div id="longeWbDialogMsg" style="font-size:13px; color:var(--ink2); line-height:1.55; white-space:pre-wrap;"></div>
        <div id="longeWbDialogInputWrap" class="field hidden">
          <input id="longeWbDialogInput" type="text" />
        </div>
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:4px;">
          <button type="button" id="longeWbDialogCancel" class="tbtn">取消</button>
          <button type="button" id="longeWbDialogOk" class="tbtn primary">确定</button>
        </div>
      </div>`;
    document.body.appendChild(dlg);
    return dlg;
  }

  window.wbConfirm = function(message, title = '确认操作') {
    return new Promise(resolve => {
      const dlg = ensureDialogEl();
      const tEl = document.getElementById('longeWbDialogTitle');
      const mEl = document.getElementById('longeWbDialogMsg');
      const iw = document.getElementById('longeWbDialogInputWrap');
      const ok = document.getElementById('longeWbDialogOk');
      const cancel = document.getElementById('longeWbDialogCancel');
      const close = document.getElementById('longeWbDialogClose');
      tEl.textContent = title;
      mEl.textContent = message;
      iw.classList.add('hidden');
      dlg.classList.remove('hidden');
      const done = val => {
        dlg.classList.add('hidden');
        ok.onclick = cancel.onclick = close.onclick = null;
        resolve(val);
      };
      ok.onclick = () => done(true);
      cancel.onclick = close.onclick = () => done(false);
    });
  };

  window.wbPrompt = function(message, defaultVal = '', title = '请输入') {
    return new Promise(resolve => {
      const dlg = ensureDialogEl();
      const tEl = document.getElementById('longeWbDialogTitle');
      const mEl = document.getElementById('longeWbDialogMsg');
      const iw = document.getElementById('longeWbDialogInputWrap');
      const inp = document.getElementById('longeWbDialogInput');
      const ok = document.getElementById('longeWbDialogOk');
      const cancel = document.getElementById('longeWbDialogCancel');
      const close = document.getElementById('longeWbDialogClose');
      tEl.textContent = title;
      mEl.textContent = message;
      iw.classList.remove('hidden');
      inp.value = defaultVal || '';
      dlg.classList.remove('hidden');
      setTimeout(() => { inp.focus(); inp.select(); }, 30);
      const done = val => {
        dlg.classList.add('hidden');
        ok.onclick = cancel.onclick = close.onclick = inp.onkeydown = null;
        resolve(val);
      };
      ok.onclick = () => done(inp.value);
      cancel.onclick = close.onclick = () => done(null);
      inp.onkeydown = e => {
        if (e.key === 'Enter') { e.preventDefault(); done(inp.value); }
        else if (e.key === 'Escape') { e.preventDefault(); done(null); }
      };
    });
  };

  // Minimalist monochrome SVG icon system (1.8px rounded stroke, 24x24 grid)
  const WB_ICONS = {
    'sidebar': '<rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="9" y1="4" x2="9" y2="20"/>',
    'layers': '<polygon points="12 3 3 8 12 13 21 8 12 3"/><polyline points="3 13 12 18 21 13"/><polyline points="3 17.5 12 22 21 17.5"/>',
    'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
    'chevron-left': '<polyline points="15 18 9 12 15 6"/>',
    'chevron-right': '<polyline points="9 18 15 12 9 6"/>',
    'search': '<circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/>',
    'help-circle': '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.4a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.7"/><circle cx="12" cy="17.2" r="0.6" fill="currentColor" stroke="none"/>',
    'skip-forward': '<polygon points="6 5 15 12 6 19 6 5"/><line x1="18" y1="5" x2="18" y2="19"/>',
    'filter': '<polygon points="3 5 21 5 14 13.5 14 19.5 10 17.5 10 13.5 3 5"/>',
    'check-circle': '<circle cx="12" cy="12" r="9"/><polyline points="8.5 12.2 11 14.7 15.8 9.6"/>',
    'play': '<polygon points="7 5 19 12 7 19 7 5"/>',
    'keyboard': '<rect x="2.5" y="6" width="19" height="12" rx="2.2"/><line x1="6.5" y1="10" x2="6.51" y2="10"/><line x1="10" y1="10" x2="10.01" y2="10"/><line x1="13.5" y1="10" x2="13.51" y2="10"/><line x1="17" y1="10" x2="17.01" y2="10"/><line x1="7.5" y1="14" x2="16.5" y2="14"/>',
    'save': '<path d="M5 4h11l3 3v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5.5A1.5 1.5 0 0 1 6.5 4z"/><polyline points="8 4 8 9 15 9 15 4"/><rect x="8.5" y="13.5" width="7" height="7" rx="0.8"/>',
    'refresh': '<path d="M20 11a8 8 0 0 0-14.6-4.4"/><polyline points="4 4 4.8 7.8 8.6 7"/><path d="M4 13a8 8 0 0 0 14.6 4.4"/><polyline points="20 20 19.2 16.2 15.4 17"/>',
    'copy': '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>',
    'more': '<circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    'file-text': '<path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V5A1.5 1.5 0 0 1 6.5 3.5z"/><polyline points="14 3.5 14 8 18 8"/><line x1="8.5" y1="12" x2="15.5" y2="12"/><line x1="8.5" y1="15.5" x2="13.5" y2="15.5"/>',
    'download': '<path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/><polyline points="8 11 12 15 16 11"/><line x1="12" y1="4" x2="12" y2="15"/>',
    'upload': '<path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/><polyline points="8 9 12 5 16 9"/><line x1="12" y1="5" x2="12" y2="15"/>',
    'palette': '<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="15.8" cy="10.5" r="1" fill="currentColor" stroke="none"/><path d="M13 15.5a2 2 0 1 1 3.2 1.6"/>',
    'rotate-ccw': '<polyline points="4 6 4 11 9 11"/><path d="M4.5 11A8 8 0 1 1 6.5 17.5"/>',
    'cursor': '<path d="M5.5 4.2l12.8 6.4-5.4 1.7-2.2 5.4z"/>',
    'marquee': '<path d="M5 3.5H4a1 1 0 0 0-1 1v1"/><path d="M19 3.5h1a1 1 0 0 1 1 1v1"/><path d="M3 18.5v1a1 1 0 0 0 1 1h1"/><path d="M21 18.5v1a1 1 0 0 1-1 1h-1"/><line x1="9" y1="3.5" x2="15" y2="3.5"/><line x1="9" y1="20.5" x2="15" y2="20.5"/><line x1="3" y1="9.5" x2="3" y2="14.5"/><line x1="21" y1="9.5" x2="21" y2="14.5"/>',
    'hand': '<path d="M18 12.5V8.5a1.5 1.5 0 0 0-3 0V6.5a1.5 1.5 0 0 0-3 0V5.5a1.5 1.5 0 0 0-3 0v7l-1.5-1.5a1.5 1.5 0 0 0-2.1 2.1l3.6 4.4A5 5 0 0 0 12.8 20H14a4.5 4.5 0 0 0 4-4.5v-3z"/>',
    'card': '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><line x1="3.5" y1="9.5" x2="20.5" y2="9.5"/><line x1="7.5" y1="13.5" x2="14.5" y2="13.5"/>',
    'note': '<line x1="4.5" y1="6.5" x2="19.5" y2="6.5"/><line x1="4.5" y1="11.5" x2="16.5" y2="11.5"/><line x1="4.5" y1="16.5" x2="13" y2="16.5"/>',
    'banner': '<rect x="3" y="5" width="18" height="14" rx="2.5"/><line x1="7" y1="10" x2="17" y2="10"/><line x1="7" y1="14" x2="13" y2="14"/>',
    'callout': '<rect x="3.5" y="5" width="17" height="14" rx="2.2"/><line x1="7.5" y1="5" x2="7.5" y2="19"/><line x1="11" y1="10" x2="17" y2="10"/><line x1="11" y1="14" x2="15.5" y2="14"/>',
    'header': '<line x1="5" y1="6" x2="5" y2="18"/><line x1="13" y1="6" x2="13" y2="18"/><line x1="5" y1="12" x2="13" y2="12"/><line x1="17" y1="18" x2="20" y2="18"/>',
    'table': '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><line x1="3.5" y1="9.5" x2="20.5" y2="9.5"/><line x1="3.5" y1="14.5" x2="20.5" y2="14.5"/><line x1="10" y1="9.5" x2="10" y2="19.5"/>',
    'flow': '<rect x="3" y="4" width="6.5" height="5.5" rx="1.5"/><rect x="14.5" y="14.5" width="6.5" height="5.5" rx="1.5"/><path d="M9.5 6.8H14a2 2 0 0 1 2 2v5.7"/><polyline points="13.8 12.4 16 14.6 18.2 12.4"/>',
    'flow-start': '<rect x="3" y="7" width="18" height="10" rx="5"/>',
    'flow-step': '<rect x="3.5" y="6" width="17" height="12" rx="2.2"/>',
    'flow-decision': '<polygon points="12 3.5 21 12 12 20.5 3 12"/>',
    'flow-exception': '<rect x="3.5" y="6" width="17" height="12" rx="2.2" stroke-dasharray="3.5 2.5"/>',
    'child-node': '<polyline points="6 4 6 14 18 14"/><polyline points="14 10 18 14 14 18"/>',
    'mindmap': '<rect x="3" y="9" width="6" height="6" rx="1.5"/><rect x="15.5" y="4" width="5.5" height="4.5" rx="1.2"/><rect x="15.5" y="15.5" width="5.5" height="4.5" rx="1.2"/><path d="M9 12h3.5M12.5 12c1.2 0 1.2-5.8 3-5.8M12.5 12c1.2 0 1.2 5.8 3 5.8"/>',
    'gantt': '<line x1="4" y1="4.5" x2="4" y2="19.5"/><rect x="7" y="6" width="9" height="3" rx="1.2"/><rect x="10" y="11" width="10" height="3" rx="1.2"/><rect x="7.5" y="16" width="6.5" height="3" rx="1.2"/>',
    'timeline': '<line x1="3" y1="12" x2="21" y2="12"/><circle cx="6.5" cy="12" r="2.2" fill="#FFFFFF"/><circle cx="12.5" cy="12" r="2.2" fill="#FFFFFF"/><circle cx="18.5" cy="12" r="2.2" fill="#FFFFFF"/>',
    'todo': '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><polyline points="7.5 11.8 9.6 14 13.4 9.6"/><line x1="15.5" y1="12" x2="17.5" y2="12"/>',
    'image': '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><circle cx="8.8" cy="9.5" r="1.4"/><path d="M4.5 17l4.8-4.6 3.5 3.4 2.7-2.6 4 3.8"/>',
    'paperclip': '<path d="M20.2 11.2l-8.4 8.4a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.6 1.6 0 0 1-2.3-2.3l7.8-7.8"/>',
    'frame': '<path d="M4 7.5V5.5A1.5 1.5 0 0 1 5.5 4H10l1.5 2h7A1.5 1.5 0 0 1 20 7.5V18.5A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5z" stroke-dasharray="3.5 2"/>',
    'link': '<path d="M5 17c2.5-6 11.5-4 14-10"/><polyline points="15 7 19 7 19 11"/><circle cx="5" cy="17" r="1.8"/>',
    'sparkles': '<path d="M12 3.5l1.6 4.9 4.9 1.6-4.9 1.6L12 16.5l-1.6-4.9L5.5 10l4.9-1.6z"/><path d="M18.5 15l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7z"/>',
    'undo': '<polyline points="9 7 4 11.5 9 16"/><path d="M4.5 11.5H15a5 5 0 0 1 0 10h-2"/>',
    'redo': '<polyline points="15 7 20 11.5 15 16"/><path d="M19.5 11.5H9a5 5 0 0 0 0 10h2"/>',
    'fit': '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9"/><path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9"/><path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15"/><path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
    'lock': '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    'unlock': '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.6"/>',
    'zoom-in': '<circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>',
    'eye': '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/>',
    'user': '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
    'clock': '<circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15 14"/>',
    'calendar': '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><line x1="3.5" y1="10" x2="20.5" y2="10"/><line x1="8" y1="3" x2="8" y2="6.5"/><line x1="16" y1="3" x2="16" y2="6.5"/>',
    'alert-circle': '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12.5"/><circle cx="12" cy="16" r="0.7" fill="currentColor" stroke="none"/>',
    'lightbulb': '<path d="M9 18h6M10 21h4M12 3.5a6 6 0 0 0-3.5 10.8c.6.5 1 1.3 1 2.2h5c0-.9.4-1.7 1-2.2A6 6 0 0 0 12 3.5z"/>',
    'message-circle': '<path d="M20 11.5a8 8 0 0 1-11.7 7.1L4 20l1.4-4.1A8 8 0 1 1 20 11.5z"/>',
    'code': '<polyline points="8 7 3 12 8 17"/><polyline points="16 7 21 12 16 17"/>',
    'trash': '<polyline points="4 6.5 20 6.5"/><path d="M9 6.5V4.8A1.3 1.3 0 0 1 10.3 3.5h3.4A1.3 1.3 0 0 1 15 4.8v1.7"/><path d="M6.5 6.5l.8 12.2A1.8 1.8 0 0 0 9.1 20.5h5.8a1.8 1.8 0 0 0 1.8-1.8l.8-12.2"/>',
    'align': '<line x1="4" y1="4" x2="4" y2="20"/><rect x="8" y="6" width="12" height="4" rx="1.2"/><rect x="8" y="14" width="8" height="4" rx="1.2"/>',
    'map': '<polygon points="3.5 6 9 4 15 6.5 20.5 4.5 20.5 18 15 20 9 17.5 3.5 19.5 3.5 6"/><line x1="9" y1="4" x2="9" y2="17.5"/><line x1="15" y1="6.5" x2="15" y2="20"/>',
    'printer': '<polyline points="7 8 7 4 17 4 17 8"/><rect x="4" y="8" width="16" height="8" rx="2"/><rect x="7" y="14" width="10" height="6" rx="1"/>',
    'zap': '<polygon points="13 3 5.5 13.5 12 13.5 11 21 18.5 10.5 12 10.5 13 3"/>',
    'archive': '<rect x="3" y="4.5" width="18" height="4.5" rx="1.2"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9"/><line x1="10" y1="13.5" x2="14" y2="13.5"/>',
    'target': '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    'move': '<polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/>',
    'plus': '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'
  };

  window.WB_ICONS = WB_ICONS;
  window.wbIcon = function(name, size = 14, extraCls = '') {
    const body = WB_ICONS[name] || WB_ICONS['card'];
    const cls = extraCls ? `wb-ico ${extraCls}` : 'wb-ico';
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  };

  window.LongeWhiteboardBridge = {
    isAvailable: isWorkerAvailable,
    getRevision: () => currentRevision,
    getBoards: () => boardsList.slice(),
    getActiveBoardId: () => activeBoardId,
    getActiveBoardMeta: () => boardsList.find(b => b.id === activeBoardId) || boardsList[0] || null,
    fetchState,
    readBoard: readBoardRaw,
    saveBoard: saveBoardRaw,
    createBoard,
    renameBoard,
    deleteBoard,
    setActiveBoard,
    saveAssetFromDataUrl,
    loadAssetDataUrl
  };
})();
