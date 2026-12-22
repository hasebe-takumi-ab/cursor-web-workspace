// 状態
const tabs = new Map(); // tabId -> tab
let activeId = null;
let projects = [];
let cursorProjects = [];
let branches = {}; // プロジェクトのパス -> 現在のブランチ名
let tabSeq = 0;

const $ = (sel) => document.querySelector(sel);
const projectsEl = $('#projects');
const tabbarEl = $('#tabbar');
const chatsEl = $('#chats');
const inputEl = $('#input');
const stopBtn = $('#stop');
const submitBtn = $('#submit');
const modelChipEl = $('#model-chip');
const modelMenuEl = $('#model-menu');
const queueEl = $('#queue');
const modeChipEl = $('#mode-chip');
const modeMenuEl = $('#mode-menu');

// 権限の扱い。Auto は Bash も含めて確認なしで進める（危険な操作は分類器が止める）
const MODE_OPTIONS = [
  { value: 'auto', label: 'Auto（全自動）', desc: 'Bash も確認なしで実行' },
  { value: 'acceptEdits', label: '編集のみ自動許可', desc: 'Bash などは確認' },
  { value: 'default', label: '毎回確認する', desc: 'すべて確認' },
];
const DEFAULT_MODE = 'auto';
function modeLabel(value) {
  const opt = MODE_OPTIONS.find((o) => o.value === value);
  return opt ? opt.label : value;
}

// ---- モデル ----
// 別名で指定するので、モデルの世代が変わっても選択肢はそのまま使える
const MODEL_OPTIONS = [
  { value: '', label: '既定' },
  { value: 'fable', label: 'Fable' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];
// 別名（'' は既定）-> 実際に使われたモデル ID。init メッセージから学習する。
// 新しい世代が出たときに古い表示が残らないよう、保存せず起動のたびにリセットする
let aliasVersions = {};

// 'claude-opus-5-5' -> 'Opus 5.5'
function prettyModel(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id || '');
  if (!m) {
    return id || '';
  }
  const name = m[1][0].toUpperCase() + m[1].slice(1);
  return m[3] ? `${name} ${m[2]}.${m[3]}` : `${name} ${m[2]}`;
}

function knownVersion(alias) {
  return aliasVersions[alias] ? prettyModel(aliasVersions[alias]) : '';
}

function modelLabel(alias) {
  const opt = MODEL_OPTIONS.find((o) => o.value === alias);
  return opt ? opt.label : alias;
}

function modelChipText(tab) {
  const choice = tab.modelChoice;
  // 実際のモデルが分かっていて、まだ送っていない選択変更がある
  if (tab.modelActual && choice !== tab.appliedChoice) {
    return `${knownVersion(choice) || modelLabel(choice)} ・次回送信から`;
  }
  if (tab.modelActual) {
    return prettyModel(tab.modelActual);
  }
  if (choice) {
    return knownVersion(choice) || modelLabel(choice);
  }
  const def = knownVersion('');
  return def ? `既定（${def}）` : '既定';
}

function renderModelChip(tab, busy) {
  if (!tab) {
    modelMenuEl.hidden = true;
    modeMenuEl.hidden = true;
    modeChipEl.hidden = true;
    return;
  }
  // 権限の扱いは Claude のタブだけ（Cursor は常に確認なし）
  modeChipEl.hidden = tab.agent === 'cursor';
  modeChipEl.textContent = `権限: ${modeLabel(tab.permissionMode)}`;
  modeChipEl.disabled = busy || tab.loading;
  if (modeChipEl.disabled || modeChipEl.hidden) {
    modeMenuEl.hidden = true;
  }
  if (tab.agent === 'cursor') {
    // Cursor のエージェントは、モデルの選択をこのアプリでは扱わない（Cursor 側の設定に従う）
    modelChipEl.textContent = `Cursor: ${tab.modelActual || 'Auto'}`;
    modelChipEl.title = 'Cursor のエージェントで動いています。モデルは Cursor 側の設定に従います';
    modelChipEl.disabled = true;
    modelMenuEl.hidden = true;
    return;
  }
  modelChipEl.textContent = `モデル: ${modelChipText(tab)}`;
  modelChipEl.title = tab.modelActual
    ? `この会話で最後に使われたモデル: ${tab.modelActual}\n選択の変更は次の送信から有効`
    : '選択の変更は次の送信から有効（送信すると実際のモデルが表示されます）';
  modelChipEl.disabled = busy || tab.loading;
  if (modelChipEl.disabled) {
    modelMenuEl.hidden = true;
  }
}

function openModelMenu() {
  const tab = tabs.get(activeId);
  if (!tab || modelChipEl.disabled) {
    return;
  }
  modelMenuEl.textContent = '';
  for (const opt of MODEL_OPTIONS) {
    const row = el('div', 'model-item');
    row.append(
      el('span', 'check', tab.modelChoice === opt.value ? '✓' : ''),
      el('span', null, opt.label),
      // 別名の行はバージョン番号だけ、「既定」の行は実際のモデル名を出す
      el('span', 'ver', opt.value ? knownVersion(opt.value).replace(/^\S+\s/, '') : knownVersion(''))
    );
    row.addEventListener('click', () => {
      tab.modelChoice = opt.value;
      modelMenuEl.hidden = true;
      renderChrome();
    });
    modelMenuEl.appendChild(row);
  }
  modelMenuEl.hidden = false;
}

function openModeMenu() {
  const tab = tabs.get(activeId);
  if (!tab || modeChipEl.disabled) {
    return;
  }
  modeMenuEl.textContent = '';
  for (const opt of MODE_OPTIONS) {
    const row = el('div', 'model-item');
    row.append(
      el('span', 'check', tab.permissionMode === opt.value ? '✓' : ''),
      el('span', null, opt.label),
      el('span', 'ver', opt.desc)
    );
    row.addEventListener('click', () => {
      tab.permissionMode = opt.value;
      modeMenuEl.hidden = true;
      renderChrome();
      saveState();
    });
    modeMenuEl.appendChild(row);
  }
  modelMenuEl.hidden = true;
  modeMenuEl.hidden = false;
}

modeChipEl.addEventListener('click', () => {
  if (modeMenuEl.hidden) {
    openModeMenu();
  } else {
    modeMenuEl.hidden = true;
  }
});

modelChipEl.addEventListener('click', () => {
  if (modelMenuEl.hidden) {
    openModelMenu();
  } else {
    modelMenuEl.hidden = true;
  }
});
document.addEventListener('click', (e) => {
  if (!modeMenuEl.hidden && !modeMenuEl.contains(e.target) && e.target !== modeChipEl) {
    modeMenuEl.hidden = true;
  }
  if (!modelMenuEl.hidden && !modelMenuEl.contains(e.target) && e.target !== modelChipEl) {
    modelMenuEl.hidden = true;
  }
});

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) {
    e.className = className;
  }
  if (text !== undefined) {
    e.textContent = text;
  }
  return e;
}

function renderMarkdown(raw) {
  return DOMPurify.sanitize(marked.parse(raw));
}

// ---- タブ管理 ----
// existing: 既存の会話を開くときの { sessionId, title }。省略すると新規会話
function newTab(project, existing, { focus = true, activateNow = true, agent = 'claude' } = {}) {
  const id = `tab-${++tabSeq}`;
  const root = el('div', 'chat');
  chatsEl.appendChild(root);
  const isCursor = (existing && existing.agent ? existing.agent : agent) === 'cursor';
  const tab = {
    id,
    project,
    agent: isCursor ? 'cursor' : 'claude', // claude | cursor
    sessionId: existing ? existing.sessionId : null,
    title: existing ? existing.title : '新規会話',
    titled: !!existing,
    status: 'idle', // idle | running | waiting | done
    root,
    current: null, // 実行中のアシスタント吹き出し { el, raw }
    pendingCount: 0,
    renderQueued: false,
    loaded: !existing, // 過去の履歴を読み込み済みか（新規会話は読み込み不要）
    loading: false,
    modelChoice: (existing && existing.model) || '', // 選択中のモデル別名（'' は既定）
    permissionMode: (existing && existing.permissionMode) || DEFAULT_MODE, // 権限の扱い（次の送信から有効）
    appliedChoice: (existing && existing.model) || '', // 直近の送信で実際に指定した別名
    modelActual: null, // init で分かった実際のモデル ID
    truncated: false, // 履歴が直近の一部だけの表示か
    hasLiveMessages: false, // このアプリで新しく送信したか（履歴の描き直しを避ける判断に使う）
    loadPromise: null,
    hit: null, // 検索ヒットへのジャンプ状態 { query, marks, index }
    queue: [], // 実行中に打ち込まれた、送信待ちの指示 { text, images }
    attachments: [], // 送信前の添付画像 { mediaType, data(base64), dataUrl }
  };
  if (isCursor) {
    root.appendChild(el('div', 'agent-banner', 'Cursor のエージェント: 編集は確認なしで実行されます。シェルは許可リストにあるものだけ動きます'));
  }
  tabs.set(id, tab);
  if (activateNow) {
    activate(id);
    if (focus) {
      inputEl.focus();
    }
  }
  return tab;
}

// 履歴から会話を開く。すでに開いていればそのタブに切り替える
function openSession(project, info, agent = 'claude') {
  for (const tab of tabs.values()) {
    if (tab.sessionId === info.sessionId) {
      activate(tab.id);
      return tab;
    }
  }
  return newTab(project, { sessionId: info.sessionId, title: info.title, agent });
}

// 読み込み済みなら何もしない。読み込み中なら、その完了を待てる Promise を返す
function loadHistory(tab, options) {
  if (tab.loaded || tab.loading) {
    return tab.loadPromise || Promise.resolve();
  }
  tab.loadPromise = doLoadHistory(tab, options || {});
  return tab.loadPromise;
}

async function doLoadHistory(tab, { full = false } = {}) {
  tab.loading = true;
  addNode(tab, el('div', 'msg info', '履歴を読み込み中…'));
  const loadingNode = tab.root.lastChild;
  try {
    const { items, truncated, model } = tab.agent === 'cursor'
      ? await window.api.loadCursorMessages(tab.sessionId, full)
      : await window.api.loadSessionMessages(tab.project.path, tab.sessionId, full);
    tab.truncated = truncated;
    if (model && !tab.modelActual) {
      tab.modelActual = model; // 履歴に記録された、この会話で最後に使われたモデル
    }
    loadingNode.remove();
    if (truncated) {
      tab.root.appendChild(el('div', 'msg info', `古い履歴は省略しています（直近 ${items.length} 件を表示）`));
    }
    for (const item of items) {
      if (item.role === 'user') {
        tab.root.appendChild(el('div', 'msg user', item.text));
      } else if (item.role === 'assistant') {
        const node = el('div', 'msg assistant');
        node.innerHTML = renderMarkdown(item.text);
        tab.root.appendChild(node);
      } else {
        const node = el('div', 'msg tool');
        appendToolSummary(tab, node, item.name, item.input);
        tab.root.appendChild(node);
      }
    }
    tab.root.appendChild(el('div', 'msg info history-end', '── ここまでが過去の履歴 ──'));
    tab.loaded = true;
  } catch (e) {
    loadingNode.remove();
    addNode(tab, el('div', 'msg error', `履歴の読み込みに失敗しました: ${(e && e.message) || e}`));
  } finally {
    tab.loading = false;
    renderChrome();
    if (tab.id === activeId) {
      scrollToBottom(tab, true);
    }
  }
}

function activate(id) {
  activeId = id;
  const tab = tabs.get(id);
  if (tab && tab.status === 'done') {
    tab.status = 'idle';
  }
  document.body.classList.toggle('has-tabs', tabs.size > 0);
  for (const [tabId, t] of tabs) {
    t.root.classList.toggle('active', tabId === id);
  }
  renderChrome();
  if (tab) {
    scrollToBottom(tab, true);
    loadHistory(tab);
  }
}

// ---- 開いているタブの保存（アプリを閉じても復元できるように） ----
let lastSavedState = '';
let stateReady = false; // 前回のタブの復元が終わるまで保存しない（空の状態で上書きしないため）

function saveState() {
  if (!stateReady) {
    return;
  }
  const state = {
    tabs: [...tabs.values()]
      .filter((t) => t.sessionId)
      .map((t) => ({ projectPath: t.project.path, sessionId: t.sessionId, title: t.title, model: t.modelChoice, permissionMode: t.permissionMode, agent: t.agent })),
    activeSessionId: tabs.get(activeId) ? tabs.get(activeId).sessionId : null,
  };
  const json = JSON.stringify(state);
  if (json !== lastSavedState) {
    lastSavedState = json;
    window.api.saveState(state);
  }
}

// ---- 履歴一覧（サイドバー） ----
const historyState = new Map(); // 種別:projectPath -> { open, loading, sessions }（同じパスを Claude と Cursor の両方に置いても混ざらないよう、種別を含める）

function getHistoryState(project, kind = 'claude') {
  const key = `${kind}:${project.path}`;
  if (!historyState.has(key)) {
    historyState.set(key, { open: false, loading: false, sessions: [] });
  }
  return historyState.get(key);
}

async function refreshHistory(project, kind = 'claude') {
  const hs = getHistoryState(project, kind);
  hs.loading = true;
  renderChrome();
  try {
    hs.sessions = kind === 'cursor' ? await window.api.listCursorSessions(project.path) : await window.api.listSessions(project.path);
  } catch (e) {
    hs.sessions = [];
  } finally {
    hs.loading = false;
    renderChrome();
  }
}

function formatTime(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) {
    return;
  }
  if (tab.status === 'running' || tab.status === 'waiting') {
    if (!confirm('実行中の会話です。中断して閉じますか？')) {
      return;
    }
    window.api.abort(id);
  }
  tab.root.remove();
  tabs.delete(id);
  if (activeId === id) {
    const rest = [...tabs.keys()];
    activeId = rest.length > 0 ? rest[rest.length - 1] : null;
  }
  activate(activeId);
}

// ユーザーが今まさにその会話を見ているか（窓が前面で、そのタブがアクティブ）
function isWatching(tab) {
  return tab.id === activeId && document.hasFocus();
}

function setStatus(tab, status) {
  tab.status = status;
  if (status === 'done' && isWatching(tab)) {
    tab.status = 'idle';
  }
  renderChrome();
}

function notifyIfUnwatched(tab, kind, body) {
  if (isWatching(tab)) {
    return;
  }
  window.api.notify({
    tabId: tab.id,
    kind,
    title: `${tab.project.name} · ${tab.title}`,
    body: body.length > 100 ? body.slice(0, 100) + '…' : body,
  });
}

// Dock バッジ: 許可待ち + 未確認の完了 の数
let lastBadge = -1;

function updateBadge() {
  let count = 0;
  for (const t of tabs.values()) {
    if (t.status === 'waiting' || t.status === 'done') {
      count++;
    }
  }
  if (count !== lastBadge) {
    lastBadge = count;
    window.api.setBadge(count);
  }
}

// 窓に戻ってきたら、アクティブなタブの「未確認の完了」は確認済みにする
window.addEventListener('focus', () => {
  const tab = tabs.get(activeId);
  if (tab && tab.status === 'done') {
    tab.status = 'idle';
    renderChrome();
  }
});

window.api.onFocusTab((tabId) => {
  if (tabs.has(tabId)) {
    activate(tabId);
  }
});

// ---- 描画（サイドバー / タブバー / 入力欄） ----
// ---- 会話の名前の変更 ----
let renaming = null; // 名前を入力中のタブ ID（入力中は、再描画で入力欄が消えないよう描画を止める）

function startRename(tab, spanEl) {
  if (renaming) {
    return;
  }
  renaming = tab.id;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'rename-input';
  input.value = tab.title;
  spanEl.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = (commit) => {
    if (finished) {
      return;
    }
    finished = true;
    renaming = null;
    const next = input.value.trim().replace(/\s+/g, ' ');
    if (commit && next && next !== tab.title) {
      applyRename(tab, next);
    }
    renderChrome();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    // 日本語入力の変換確定中の Enter は、名前の確定にしない
    if (e.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());
}

// 手動の名前を優先し、自動の名前（最初の指示の頭）で上書きしない。
// Claude は会話の記録に保存する（履歴・検索・Claude Code 側にも反映）。Cursor はこのアプリのタブ名だけ
function applyRename(tab, title) {
  tab.title = title;
  tab.titled = true;
  if (tab.sessionId && tab.status !== 'running' && tab.status !== 'waiting') {
    saveRename(tab, title);
  } else {
    tab.pendingTitle = title; // 記録がまだ無い・書き込み中の会話は、返信が終わってから保存する
  }
}

async function saveRename(tab, title) {
  const r = tab.agent === 'cursor'
    ? await window.api.renameCursorSession(tab.sessionId, title)
    : await window.api.renameSession(tab.project.path, tab.sessionId, title);
  if (!r.ok) {
    addNode(tab, el('div', 'msg error', `会話の名前を保存できませんでした: ${r.message}`));
    return;
  }
  if (getHistoryState(tab.project, tab.agent).open) {
    refreshHistory(tab.project, tab.agent);
  }
  ensureAllSessions(true);
}

// クリックのたびに画面を描き直すので、ブラウザの dblclick は 2 回目に届かない。
// 同じ会話の名前を 0.5 秒以内に 2 回クリックしたら、名前の変更を始める
let lastNameClick = { id: null, at: 0 };

function onTitleClick(tab, nameEl, ev) {
  if (ev.target === nameEl) {
    const now = Date.now();
    if (lastNameClick.id === tab.id && now - lastNameClick.at < 500) {
      lastNameClick = { id: null, at: 0 };
      startRename(tab, nameEl);
      return;
    }
    lastNameClick = { id: tab.id, at: now };
    // すでに表示中の会話は描き直さない（2 回目のクリックを同じ要素で受けるため）
    if (tab.id === activeId) {
      return;
    }
  }
  activate(tab.id);
}

function renderChrome() {
  if (renaming) {
    return;
  }
  // サイドバー
  projectsEl.textContent = '';
  projectsEl.appendChild(el('div', 'section-head', 'Claude'));
  for (const project of projects) {
    renderProject(project, 'claude');
  }
  projectsEl.appendChild(el('div', 'section-head', 'Cursor'));
  for (const project of cursorProjects) {
    renderProject(project, 'cursor');
  }
  updateBadge();
  saveState();
  renderTabbarAndInput();
}

// このプロジェクトの Unity を前面に出す（動いていなければ起動して前面に出す）
function unityButton(project) {
  const btn = el('button', 'unity-btn', 'Unity');
  btn.title = 'このプロジェクトの Unity を前面に出す（起動していなければ起動）';
  btn.addEventListener('click', async () => {
    if (btn.disabled) {
      return;
    }
    btn.disabled = true;
    btn.textContent = '…';
    try {
      const r = await window.api.focusUnity(project.path);
      if (r.action === 'error') {
        alert(`Unity を前面に出せませんでした\n${r.message}`);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Unity';
    }
  });
  return btn;
}

function renderProject(project, kind) {
  const box = el('div', 'project');
  const head = el('div', 'project-head');
  const dot = el('span', 'dot');
  dot.style.background = project.color;
  const name = el('span', 'name', project.name);
  name.title = project.path;
  const add = el('button', null, '＋');
  add.title = '新規会話';
  add.addEventListener('click', () => newTab(project, null, { agent: kind }));
  head.append(dot, name);
  if (kind === 'claude') {
    head.append(unityButton(project));
  }
  head.append(add);
  box.appendChild(head);
  if (branches[project.path]) {
    const branch = el('div', 'branch', `⎇ ${branches[project.path]}`);
    branch.title = `現在のブランチ: ${branches[project.path]}`;
    box.appendChild(branch);
  }
  for (const tab of tabs.values()) {
    if (tab.project !== project || tab.agent !== kind) {
      continue;
    }
    const row = el('div', 'conv' + (tab.id === activeId ? ' active' : ''));
    const rowTitle = el('span', 'title', tab.title);
    rowTitle.title = 'ダブルクリックで名前を変更';
    row.append(el('span', `status ${tab.status}`), rowTitle);
    row.addEventListener('click', (ev) => onTitleClick(tab, rowTitle, ev));
    box.appendChild(row);
  }

  // 履歴（開いていない過去の会話）
  const hs = getHistoryState(project, kind);
  const toggle = el('div', 'history-toggle', `${hs.open ? '▼' : '▶'} 履歴`);
  toggle.addEventListener('click', () => {
    hs.open = !hs.open;
    if (hs.open) {
      refreshHistory(project, kind);
    } else {
      renderChrome();
    }
  });
  box.appendChild(toggle);
  if (hs.open) {
    const openIds = new Set([...tabs.values()].map((t) => t.sessionId).filter(Boolean));
    const rows = hs.sessions.filter((s) => !openIds.has(s.sessionId));
    if (hs.loading && rows.length === 0) {
      box.appendChild(el('div', 'history-note', '読み込み中…'));
    } else if (rows.length === 0) {
      box.appendChild(el('div', 'history-note', '履歴はありません'));
    }
    for (const s of rows) {
      const row = el('div', 'history-row');
      row.title = s.title;
      row.append(el('span', 'title', s.title), el('span', 'time', formatTime(s.lastModified)));
      row.addEventListener('click', () => openSession(project, s, kind));
      box.appendChild(row);
    }
  }
  projectsEl.appendChild(box);
}

// タブバーを作り直す前のスクロール位置と、そのときのアクティブなタブ
let tabbarScrollLeft = 0;
let tabbarShownId = null;

function renderTabbarAndInput() {
  renderAttachments();
  // タブバー（作り直すとスクロール位置が戻るので、前の位置を覚えておく）
  tabbarScrollLeft = tabbarEl.scrollLeft;
  tabbarEl.textContent = '';
  let activeTabEl = null;
  for (const tab of tabs.values()) {
    const t = el('div', 'tab' + (tab.id === activeId ? ' active' : ''));
    if (tab.id === activeId) {
      activeTabEl = t;
    }
    t.style.setProperty('--tab-color', tab.project.color);
    const close = el('button', 'close', '×');
    close.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeTab(tab.id);
    });
    t.append(el('span', `status ${tab.status}`));
    if (tab.agent === 'cursor') {
      t.append(el('span', 'agent-tag', 'Cursor'));
    }
    const tabTitle = el('span', 'title');
    const tabName = el('span', 'tab-name', tab.title);
    // タブの色でプロジェクトを見分けるので、名前にはプロジェクト名を付けない（ホバーで出す）
    t.title = tab.project.name;
    tabName.title = `${tab.project.name}\nダブルクリックで名前を変更`;
    tabTitle.append(tabName);
    t.append(tabTitle, close);
    t.addEventListener('click', (ev) => onTitleClick(tab, tabName, ev));
    tabbarEl.appendChild(t);
  }
  if (activeTabEl && activeId !== tabbarShownId) {
    // 開いたタブ・切り替えたタブは、見える位置までスクロールする
    activeTabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else {
    // アクティブなタブが同じ更新では、スクロール位置を動かさない
    tabbarEl.scrollLeft = tabbarScrollLeft;
  }
  tabbarShownId = activeId;

  // 入力欄
  const active = tabs.get(activeId);
  const busy = !!active && (active.status === 'running' || active.status === 'waiting');
  stopBtn.hidden = !busy;
  submitBtn.textContent = busy ? '待機に追加' : '送信';
  submitBtn.title = busy ? '今の応答が終わったら自動で送ります' : '';
  renderQueue();
  renderModelChip(active, busy);
  renderHitBar();
}

// ---- メッセージ追加 ----
function isNearBottom(tab) {
  const r = tab.root;
  return r.scrollHeight - r.scrollTop - r.clientHeight < 120;
}

function scrollToBottom(tab, force) {
  if (force || isNearBottom(tab)) {
    tab.root.scrollTop = tab.root.scrollHeight;
  }
}

function addNode(tab, node) {
  const stick = isNearBottom(tab);
  tab.root.appendChild(node);
  scrollToBottom(tab, stick);
}

function addUser(tab, text, images) {
  const node = el('div', 'msg user', text);
  if (images && images.length > 0) {
    const row = el('div', 'sent-images');
    for (const img of images) {
      const thumb = document.createElement('img');
      thumb.src = img.dataUrl;
      row.appendChild(thumb);
    }
    node.appendChild(row);
  }
  addNode(tab, node);
}

function appendAssistantText(tab, text) {
  if (!tab.current) {
    const node = el('div', 'msg assistant');
    tab.current = { el: node, raw: '' };
    addNode(tab, node);
  }
  tab.current.raw += text;
  if (!tab.renderQueued) {
    tab.renderQueued = true;
    requestAnimationFrame(() => {
      tab.renderQueued = false;
      if (tab.current) {
        const stick = isNearBottom(tab);
        tab.current.el.innerHTML = renderMarkdown(tab.current.raw);
        scrollToBottom(tab, stick);
      }
    });
  }
}

function flushAssistant(tab) {
  if (tab.current) {
    tab.current.el.innerHTML = renderMarkdown(tab.current.raw);
    tab.lastText = tab.current.raw; // 完了通知の本文に使う
    tab.current = null;
  }
}

function summarizeTool(name, input) {
  if (input && typeof input === 'object') {
    if (typeof input.command === 'string') {
      return input.command;
    }
    if (typeof input.file_path === 'string') {
      return input.file_path;
    }
    if (typeof input.pattern === 'string') {
      return input.pattern;
    }
    if (typeof input.url === 'string') {
      return input.url;
    }
  }
  const json = JSON.stringify(input);
  return json && json.length > 200 ? json.slice(0, 200) + '…' : json;
}

function addToolLine(tab, name, input) {
  flushAssistant(tab);
  const node = el('div', 'msg tool');
  appendToolSummary(tab, node, name, input);
  addNode(tab, node);
}

// ツール行の中身。編集行のパスは、クリックで開ける（Claude は Rider、Cursor は Sublime Text）
function appendToolSummary(tab, node, name, input) {
  node.append(el('b', null, name), document.createTextNode('  '));
  const filePath = input && typeof input.file_path === 'string' ? input.file_path : '';
  if ((name === 'Edit' || name === 'Write') && filePath) {
    const link = el('span', 'file-link', filePath);
    link.title = tab.agent === 'cursor' ? 'クリックで Sublime Text で開く' : 'クリックで Rider（Unity プロジェクト）で開く';
    link.addEventListener('click', async () => {
      const r = await window.api.openFile(tab.project.path, filePath, tab.agent);
      if (!r.ok) {
        addNode(tab, el('div', 'msg error', r.message));
      }
    });
    node.appendChild(link);
    return;
  }
  node.appendChild(document.createTextNode(summarizeTool(name, input)));
}

// ---- 権限確認 / AskUserQuestion ----
function addPermission(tab, ev) {
  flushAssistant(tab);
  tab.pendingCount++;
  setStatus(tab, 'waiting');
  const isQuestion = ev.toolName === 'AskUserQuestion';
  notifyIfUnwatched(tab, 'waiting', isQuestion ? '質問があります' : `許可待ち: ${ev.title || ev.toolName}`);

  const card = el('div', 'msg perm');
  const respond = (decision, answers) => {
    window.api.respondPermission({ tabId: tab.id, id: ev.id, decision, answers });
    resolveCard(tab, card);
  };

  if (ev.toolName === 'AskUserQuestion' && Array.isArray(ev.input.questions)) {
    card.appendChild(el('div', 'head', '❓ 質問'));
    const answers = {};
    for (const q of ev.input.questions) {
      const box = el('div', 'q');
      box.appendChild(el('div', 'qtext', q.question));
      const selected = new Set();
      const sync = () => {
        answers[q.question] = [...selected].join(', ');
      };
      for (const opt of q.options || []) {
        const b = el('button', 'opt');
        b.type = 'button';
        b.appendChild(document.createTextNode(opt.label));
        if (opt.description) {
          b.appendChild(el('small', null, opt.description));
        }
        b.addEventListener('click', () => {
          if (q.multiSelect) {
            if (selected.has(opt.label)) {
              selected.delete(opt.label);
            } else {
              selected.add(opt.label);
            }
          } else {
            selected.clear();
            selected.add(opt.label);
          }
          for (const sib of box.querySelectorAll('.opt')) {
            sib.classList.toggle('selected', selected.has(sib.firstChild.textContent));
          }
          sync();
        });
        box.appendChild(b);
      }
      card.appendChild(box);
    }
    const buttons = el('div', 'buttons');
    const ok = el('button', 'primary', '回答する');
    ok.type = 'button';
    ok.addEventListener('click', () => {
      const missing = ev.input.questions.some((q) => !answers[q.question]);
      if (missing) {
        alert('すべての質問に回答してください');
        return;
      }
      respond('allow', answers);
    });
    const skip = el('button', 'danger', 'スキップ');
    skip.type = 'button';
    skip.addEventListener('click', () => respond('deny'));
    buttons.append(ok, skip);
    card.appendChild(buttons);
  } else {
    card.appendChild(el('div', 'head', `🔧 ${ev.title || ev.toolName + ' の実行を許可しますか？'}`));
    const detail = el('pre', null, summarizeToolDetail(ev.toolName, ev.input));
    card.appendChild(detail);
    const buttons = el('div', 'buttons');
    const allow = el('button', 'primary', '許可');
    const always = el('button', null, '常に許可');
    const deny = el('button', 'danger', '拒否');
    for (const b of [allow, always, deny]) {
      b.type = 'button';
    }
    allow.addEventListener('click', () => respond('allow'));
    always.addEventListener('click', () => respond('allowAlways'));
    deny.addEventListener('click', () => respond('deny'));
    buttons.append(allow, always, deny);
    card.appendChild(buttons);
  }
  card.dataset.permId = ev.id;
  addNode(tab, card);
}

function summarizeToolDetail(name, input) {
  if (typeof input.command === 'string') {
    return input.command;
  }
  if (name === 'Edit' && typeof input.file_path === 'string') {
    return `${input.file_path}\n--- old\n${input.old_string}\n+++ new\n${input.new_string}`;
  }
  if (name === 'Write' && typeof input.file_path === 'string') {
    const c = String(input.content || '');
    return `${input.file_path}\n\n${c.length > 3000 ? c.slice(0, 3000) + '\n…' : c}`;
  }
  return JSON.stringify(input, null, 2);
}

function resolveCard(tab, card) {
  card.classList.add('resolved');
  for (const b of card.querySelectorAll('button')) {
    b.disabled = true;
  }
  tab.pendingCount = Math.max(0, tab.pendingCount - 1);
  if (tab.pendingCount === 0 && tab.status === 'waiting') {
    setStatus(tab, 'running');
  }
}

// ---- メインプロセスからのイベント ----
window.api.onEvent((ev) => {
  const tab = tabs.get(ev.tabId);
  if (!tab) {
    return;
  }
  switch (ev.type) {
    case 'session':
      tab.sessionId = ev.sessionId;
      if (ev.model) {
        tab.modelActual = ev.model;
        if (tab.agent !== 'cursor') {
          aliasVersions[tab.appliedChoice] = ev.model; // この別名が今どのバージョンかを覚える
        }
      }
      renderChrome();
      break;
    case 'text':
      appendAssistantText(tab, ev.text);
      break;
    case 'tool':
      addToolLine(tab, ev.name, ev.input);
      break;
    case 'permission':
      addPermission(tab, ev);
      break;
    case 'permissionCancelled': {
      const card = tab.root.querySelector(`[data-perm-id="${ev.id}"]`);
      if (card) {
        resolveCard(tab, card);
      }
      break;
    }
    case 'result':
      flushAssistant(tab);
      if (ev.isError) {
        addNode(tab, el('div', 'msg error', `エラー: ${ev.subtype}\n${(ev.errors || []).join('\n')}`));
      } else if (typeof ev.cost === 'number') {
        addNode(tab, el('div', 'msg info', `完了（$${ev.cost.toFixed(4)}）`));
      }
      break;
    case 'error':
      flushAssistant(tab);
      addNode(tab, el('div', 'msg error', ev.message));
      break;
    case 'done':
      flushAssistant(tab);
      tab.pendingCount = 0;
      if (ev.aborted) {
        addNode(tab, el('div', 'msg info', '中断しました'));
      }
      setStatus(tab, 'done');
      if (!ev.aborted) {
        const summary = (tab.lastText || '').replace(/\s+/g, ' ').trim();
        notifyIfUnwatched(tab, 'done', summary ? `完了: ${summary}` : '完了しました');
      }
      if (tab.agent !== 'cursor') {
        refreshUsage(false);
      }
      if (tab.pendingTitle && tab.sessionId) {
        saveRename(tab, tab.pendingTitle);
        tab.pendingTitle = null;
      }
      if (getHistoryState(tab.project, tab.agent).open) {
        refreshHistory(tab.project, tab.agent);
      }
      if (ev.aborted) {
        // 停止したときは、待機中の指示も送らない
        tab.queue = [];
        renderQueue();
      } else {
        sendNextQueued(tab);
      }
      break;
  }
});

// ---- 送信 ----
function send() {
  const tab = tabs.get(activeId);
  const images = tab ? tab.attachments : [];
  // 画像だけで送るときは、決まった一文を添える
  const text = inputEl.value.trim() || (images.length > 0 ? '添付した画像を確認してください' : '');
  if (!tab || !text || tab.loading) {
    return;
  }
  inputEl.value = '';
  tab.attachments = [];
  renderAttachments();
  if (tab.status === 'running' || tab.status === 'waiting') {
    // 実行中の指示は待機列に積み、今の応答が終わったら自動で送る
    tab.queue.push({ text, images });
    renderQueue();
    return;
  }
  dispatch(tab, text, images);
}

// 待機列の先頭を送る（応答の完了時に呼ぶ）
function sendNextQueued(tab) {
  const next = tab.queue.shift();
  renderQueue();
  if (next) {
    dispatch(tab, next.text, next.images);
  }
}

function renderQueue() {
  const tab = tabs.get(activeId);
  queueEl.textContent = '';
  const queue = tab ? tab.queue : [];
  queueEl.hidden = queue.length === 0;
  queue.forEach((item, index) => {
    const row = el('div', 'queue-item');
    const label = item.text.replace(/\s+/g, ' ').slice(0, 60) + (item.images.length > 0 ? `（画像${item.images.length}枚）` : '');
    const cancel = el('button', null, '✕');
    cancel.type = 'button';
    cancel.title = '待機中の指示を取り消す';
    cancel.addEventListener('click', () => {
      tab.queue.splice(index, 1);
      renderQueue();
    });
    row.append(el('span', 'queue-label', `待機中: ${label}`), cancel);
    queueEl.appendChild(row);
  });
}

function dispatch(tab, text, images) {
  if (!tab.titled) {
    tab.title = text.replace(/\s+/g, ' ').slice(0, 24);
    tab.titled = true;
  }
  const typedCommand = /^\/(\S+)/.exec(text);
  if (typedCommand && tab.agent !== 'cursor') {
    recordUsage(typedCommand[1]);
  }
  addUser(tab, text, images);
  tab.lastText = '';
  setStatus(tab, 'running');
  tab.appliedChoice = tab.modelChoice;
  tab.hasLiveMessages = true;
  window.api.send({
    tabId: tab.id,
    agent: tab.agent,
    cwd: tab.project.path,
    sessionId: tab.sessionId,
    text,
    model: tab.modelChoice,
    permissionMode: tab.permissionMode,
    images: images.map((img) => ({ mediaType: img.mediaType, data: img.data })),
  });
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  send();
});

// ---- 今月の使用量（Claude） ----
const usageEl = $('#usage');
let usageAt = 0;
const USAGE_REFRESH_MS = 5 * 60 * 1000;

function formatMoney(n, currency, digits = 0) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  } catch (e) {
    return `${Math.round(n)} ${currency}`;
  }
}

function renderUsage(u) {
  usageEl.textContent = '';
  if (!u) {
    usageEl.hidden = true;
    return;
  }
  const pct = Math.round(u.percent * 10) / 10;
  usageEl.className = pct >= 95 ? 'critical' : pct >= 80 ? 'warn' : '';
  usageEl.hidden = false;
  usageEl.title = `Claude の今月の追加利用: ${formatMoney(u.used, u.currency)} / ${formatMoney(u.limit, u.currency)}（${pct}%）\n取得: ${new Date(u.at).toLocaleTimeString()}\nクリックで更新`;
  const line = el('div', null, 'Claude 今月 ');
  line.appendChild(el('b', 'figure', `${formatMoney(u.used, u.currency)} / ${formatMoney(u.limit, u.currency)}（${pct}%）`));
  const bar = el('div', 'bar');
  const fill = document.createElement('span');
  fill.style.width = `${Math.min(pct, 100)}%`;
  bar.appendChild(fill);
  usageEl.append(line, bar);
  if (u.today) {
    // 記録の最初の日などは、基準が今日の最初の取得値なので、それ以前の分は含まれない
    const day = el('div', 'today', `今日 +${formatMoney(u.today.amount, u.currency, 2)}${u.today.partial ? ' *' : ''}`);
    day.title = u.today.partial
      ? '* 昨日の記録がないため、今日このアプリが最初に取得した時点からの増加分です（それ以前の分は含みません）'
      : '昨日の最後の記録からの増加分（0 時で切り替わり）。このアプリ以外で使った分も含みます';
    usageEl.appendChild(day);
  }
}

// 取得に失敗したときは、前回の表示をそのまま残す（取得できない組織では最初から出ない）
async function refreshUsage(force) {
  if (!force && Date.now() - usageAt < USAGE_REFRESH_MS) {
    return;
  }
  usageAt = Date.now();
  try {
    const u = await window.api.getUsage();
    if (u || force) {
      renderUsage(u);
    }
  } catch (e) {
    // 表示を変えない
  }
}
usageEl.addEventListener('click', () => refreshUsage(true));

// ---- 画像の添付 ----
const attachmentsEl = $('#attachments');
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 5;
let attachNote = '';
let attachNoteTimer = null;

function showAttachNote(message) {
  attachNote = message;
  clearTimeout(attachNoteTimer);
  attachNoteTimer = setTimeout(() => {
    attachNote = '';
    renderAttachments();
  }, 4000);
  renderAttachments();
}

function renderAttachments() {
  const tab = tabs.get(activeId);
  attachmentsEl.textContent = '';
  const list = tab ? tab.attachments : [];
  attachmentsEl.hidden = list.length === 0 && !attachNote;
  list.forEach((img, i) => {
    const box = el('div', 'attach');
    const thumb = document.createElement('img');
    thumb.src = img.dataUrl;
    const remove = el('button', null, '×');
    remove.type = 'button';
    remove.title = '外す';
    remove.addEventListener('click', () => {
      tab.attachments.splice(i, 1);
      renderAttachments();
    });
    box.append(thumb, remove);
    attachmentsEl.appendChild(box);
  });
  if (attachNote) {
    attachmentsEl.appendChild(el('span', 'attach-note', attachNote));
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function addImageFiles(files) {
  const tab = tabs.get(activeId);
  if (!tab) {
    return;
  }
  const notes = [];
  for (const file of files) {
    if (!IMAGE_TYPES.includes(file.type)) {
      notes.push(`${file.name || '画像'}: png / jpg / gif / webp のみ添付できます`);
    } else if (file.size > MAX_IMAGE_BYTES) {
      notes.push(`${file.name || '画像'}: 5MB を超えています`);
    } else if (tab.attachments.length >= MAX_IMAGES) {
      notes.push(`画像は 1 回に ${MAX_IMAGES} 枚までです`);
      break;
    } else {
      const dataUrl = await readAsDataUrl(file);
      tab.attachments.push({ mediaType: file.type, data: dataUrl.slice(dataUrl.indexOf(',') + 1), dataUrl });
    }
  }
  renderAttachments();
  if (notes.length > 0) {
    showAttachNote(notes[0]);
  }
}

// 貼り付け: 画像があれば添付にし、文字の貼り付けはそのまま通す
inputEl.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
  if (files.length > 0) {
    e.preventDefault();
    addImageFiles(files);
  }
});

const composerEl = $('#composer');
composerEl.addEventListener('dragover', (e) => {
  if ([...e.dataTransfer.types].includes('Files')) {
    e.preventDefault();
    composerEl.classList.add('dragover');
  }
});
composerEl.addEventListener('dragleave', () => composerEl.classList.remove('dragover'));
composerEl.addEventListener('drop', (e) => {
  e.preventDefault();
  composerEl.classList.remove('dragover');
  addImageFiles([...e.dataTransfer.files]);
});
// 入力欄の外に落としても、アプリが画像ファイルを開いてしまわないようにする
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

// ---- スラッシュコマンド補完 ----
const slashMenuEl = $('#slash-menu');
// プロジェクトのパス -> 取得済みコマンド一覧 / 取得中の Promise
const commandsByCwd = new Map();
const commandsLoading = new Map();
const slash = { items: [], selected: 0, open: false, dismissedFor: null };

function ensureCommands(cwd) {
  if (commandsByCwd.has(cwd) || commandsLoading.has(cwd)) {
    return;
  }
  const p = window.api.listCommands(cwd).then((list) => {
    commandsByCwd.set(cwd, list);
    commandsLoading.delete(cwd);
    updateSlashMenu();
  });
  commandsLoading.set(cwd, p);
}

// 一覧は 60 秒キャッシュなので、メニューを開くたびに古ければ取り直せるよう、一定時間で破棄する
setInterval(() => {
  commandsByCwd.clear();
}, 5 * 60 * 1000);

// 入力欄の先頭が「/名前」（空白なし）で、カーソルがその中にあるときだけ候補を出す
function slashQuery() {
  const upToCursor = inputEl.value.slice(0, inputEl.selectionStart);
  const m = /^\/(\S*)$/.exec(upToCursor);
  return m ? m[1] : null;
}

// よく使うコマンドを上に出すための使用回数（このアプリ内のみ。保存できなければ記録しないだけ）
const USAGE_KEY = 'claude-tabs.slashUsage';
function loadUsage() {
  try {
    return JSON.parse(localStorage.getItem(USAGE_KEY) || '{}');
  } catch (e) {
    return {};
  }
}
function recordUsage(name) {
  try {
    const usage = loadUsage();
    usage[name] = (usage[name] || 0) + 1;
    localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
  } catch (e) {
    // 保存できなくても補完自体は動く
  }
}

function rankCommand(cmd, q) {
  const name = cmd.name.toLowerCase();
  if (q === '') {
    return 0;
  }
  if (name.startsWith(q)) {
    return 0;
  }
  if (cmd.aliases.some((a) => a.toLowerCase().startsWith(q))) {
    return 1;
  }
  if (name.includes(q)) {
    return 2;
  }
  return -1;
}

function updateSlashMenu() {
  const tab = tabs.get(activeId);
  // スラッシュ補完は Claude のコマンド一覧なので、Cursor のタブでは出さない
  const q = tab && tab.agent !== 'cursor' ? slashQuery() : null;
  if (q === null || slash.dismissedFor === inputEl.value) {
    closeSlashMenu();
    return;
  }
  ensureCommands(tab.project.path);
  const list = commandsByCwd.get(tab.project.path);
  slashMenuEl.textContent = '';
  slash.open = true;
  slashMenuEl.hidden = false;
  if (!list) {
    slash.items = [];
    slashMenuEl.appendChild(el('div', 'slash-empty', 'コマンドを読み込み中…'));
    return;
  }
  const needle = q.toLowerCase();
  const ranked = [];
  for (const cmd of list) {
    const rank = rankCommand(cmd, needle);
    if (rank >= 0) {
      ranked.push({ cmd, rank });
    }
  }
  // 前方一致を先に、同順位は使用回数の多い順、それも同じなら名前順（list は名前順済みで、sort は安定）
  const usage = loadUsage();
  ranked.sort((a, b) => a.rank - b.rank || (usage[b.cmd.name] || 0) - (usage[a.cmd.name] || 0));
  slash.items = ranked.map((r) => r.cmd);
  slash.selected = Math.min(slash.selected, Math.max(slash.items.length - 1, 0));
  if (slash.items.length === 0) {
    slashMenuEl.appendChild(el('div', 'slash-empty', '一致するコマンドがありません'));
    return;
  }
  slash.items.forEach((cmd, i) => {
    const row = el('div', 'slash-item' + (i === slash.selected ? ' selected' : ''));
    row.append(el('span', 'name', '/' + cmd.name));
    if (cmd.argumentHint) {
      row.append(el('span', 'hint', cmd.argumentHint));
    }
    row.append(el('span', 'desc', cmd.description));
    // mousedown で処理し、入力欄からフォーカスが外れないようにする
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      acceptSlash(cmd);
    });
    slashMenuEl.appendChild(row);
  });
  const selectedRow = slashMenuEl.querySelector('.selected');
  if (selectedRow) {
    selectedRow.scrollIntoView({ block: 'nearest' });
  }
}

function closeSlashMenu() {
  slash.open = false;
  slash.items = [];
  slash.selected = 0;
  slashMenuEl.hidden = true;
}

function acceptSlash(cmd) {
  const cursor = inputEl.selectionStart;
  const rest = inputEl.value.slice(cursor);
  recordUsage(cmd.name);
  const inserted = '/' + cmd.name + ' ';
  inputEl.value = inserted + rest.replace(/^\s+/, '');
  inputEl.setSelectionRange(inserted.length, inserted.length);
  closeSlashMenu();
  inputEl.focus();
}

function slashMenuActive() {
  return slash.open && slash.items.length > 0;
}

inputEl.addEventListener('input', () => {
  slash.dismissedFor = null;
  slash.selected = 0;
  updateSlashMenu();
});
inputEl.addEventListener('click', updateSlashMenu);
inputEl.addEventListener('blur', closeSlashMenu);

inputEl.addEventListener('keydown', (e) => {
  // 日本語入力の変換確定中は何もしない
  if (e.isComposing || e.keyCode === 229) {
    return;
  }
  // Cmd+Enter / Ctrl+Enter で送信（候補が出ていても送信を優先）
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    closeSlashMenu();
    send();
    return;
  }
  if (slashMenuActive()) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = slash.items.length;
      slash.selected = (slash.selected + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      updateSlashMenu();
      return;
    }
    // Tab / Enter で選択中の候補を入力欄に入れる（Enter は候補が出ている間だけ。改行にはしない）
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault();
      acceptSlash(slash.items[slash.selected]);
      return;
    }
  }
  if (e.key === 'Escape' && slash.open) {
    e.preventDefault();
    slash.dismissedFor = inputEl.value;
    closeSlashMenu();
  }
});

stopBtn.addEventListener('click', () => {
  if (activeId) {
    window.api.abort(activeId);
  }
});

// ---- 検索ヒットへのジャンプ ----
const hitbarEl = $('#hitbar');

// 履歴メッセージ（ユーザー発言と返答）の本文から検索語を探して <mark> で囲む。件数を返す
function applyHighlights(tab, query) {
  const needle = query.toLowerCase();
  const targets = tab.root.querySelectorAll('.msg.user, .msg.assistant');
  for (const target of targets) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      textNodes.push(walker.currentNode);
    }
    for (const node of textNodes) {
      const text = node.nodeValue;
      const lower = text.toLowerCase();
      let idx = lower.indexOf(needle);
      if (idx === -1) {
        continue;
      }
      const frag = document.createDocumentFragment();
      let pos = 0;
      while (idx !== -1) {
        frag.appendChild(document.createTextNode(text.slice(pos, idx)));
        frag.appendChild(el('mark', 'hit', text.slice(idx, idx + needle.length)));
        pos = idx + needle.length;
        idx = lower.indexOf(needle, pos);
      }
      frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    }
  }
  return tab.root.querySelectorAll('mark.hit').length;
}

function clearHits(tab) {
  for (const mark of tab.root.querySelectorAll('mark.hit')) {
    const parent = mark.parentNode;
    parent.replaceChild(document.createTextNode(mark.textContent), mark);
    parent.normalize();
  }
  tab.hit = null;
  renderHitBar();
}

function goToHit(tab, index) {
  const marks = tab.hit.marks;
  const prev = marks[tab.hit.index];
  if (prev) {
    prev.classList.remove('current');
  }
  tab.hit.index = (index + marks.length) % marks.length;
  const mark = marks[tab.hit.index];
  mark.classList.add('current');
  mark.scrollIntoView({ block: 'center' });
  renderHitBar();
}

async function jumpToQuery(tab, query) {
  clearHits(tab);
  await loadHistory(tab); // 読み込み中ならその完了を待つ
  let count = applyHighlights(tab, query);
  // 表示中の直近の履歴にヒットがなければ、省略された古い履歴を全件読み込み直す
  if (count === 0 && tab.truncated && !tab.hasLiveMessages) {
    tab.root.textContent = '';
    tab.loaded = false;
    await loadHistory(tab, { full: true });
    count = applyHighlights(tab, query);
  }
  if (count === 0) {
    tab.hit = { query, marks: [], index: 0 };
    renderHitBar();
    return;
  }
  tab.hit = { query, marks: [...tab.root.querySelectorAll('mark.hit')], index: 0 };
  goToHit(tab, 0);
}

function renderHitBar() {
  const tab = tabs.get(activeId);
  hitbarEl.textContent = '';
  if (!tab || !tab.hit) {
    hitbarEl.hidden = true;
    return;
  }
  hitbarEl.hidden = false;
  const { query, marks, index } = tab.hit;
  hitbarEl.appendChild(el('span', 'hit-query', `「${query}」`));
  if (marks.length === 0) {
    hitbarEl.appendChild(el('span', null, '画面上に見つかりません（ツール実行結果の中など）'));
  } else {
    hitbarEl.appendChild(el('span', null, `${index + 1} / ${marks.length}`));
    const up = el('button', null, '▲');
    const down = el('button', null, '▼');
    up.addEventListener('click', () => goToHit(tab, tab.hit.index - 1));
    down.addEventListener('click', () => goToHit(tab, tab.hit.index + 1));
    hitbarEl.append(up, down);
  }
  const close = el('button', null, '×');
  close.addEventListener('click', () => clearHits(tab));
  hitbarEl.appendChild(close);
}

// ---- 検索 ----
const searchInput = $('#search');
const resultsEl = $('#results');
let allSessions = []; // 全プロジェクトの会話一覧（タイトル検索用）
let allSessionsLoadedAt = 0;
let bodySearch = null; // 本文検索 { id, query, hits: [], progress, finished }
let searchSeq = 0;
const RESULT_LIMIT = 100;

function projectOf(path) {
  return projects.find((p) => p.path === path);
}

async function ensureAllSessions(force) {
  if (!force && Date.now() - allSessionsLoadedAt < 10000) {
    return;
  }
  allSessions = await window.api.listAllSessions();
  allSessionsLoadedAt = Date.now();
}

function cancelBodySearch() {
  if (bodySearch && !bodySearch.finished) {
    window.api.cancelSearch();
  }
  bodySearch = null;
}

function exitSearch() {
  cancelBodySearch();
  searchInput.value = '';
  resultsEl.hidden = true;
  resultsEl.textContent = '';
  projectsEl.hidden = false;
}

function openResult(r, jumpQuery) {
  const project = projectOf(r.projectPath);
  if (!project) {
    return;
  }
  const tab = openSession(project, { sessionId: r.sessionId, title: r.title });
  if (jumpQuery) {
    jumpToQuery(tab, jumpQuery);
  }
}

function resultRow(r, snippet, count, jumpQuery) {
  const project = projectOf(r.projectPath);
  const row = el('div', 'result');
  row.appendChild(el('div', 'r-title', r.title));
  const meta = el('div', 'r-meta');
  const dot = el('span', 'dot');
  dot.style.background = project ? project.color : '#888';
  meta.append(dot, el('span', null, project ? project.name : r.projectPath), el('span', null, formatTime(r.lastModified)));
  if (count) {
    meta.appendChild(el('span', 'count', `${count} 件`));
  }
  row.appendChild(meta);
  if (snippet) {
    const sn = el('div', 'r-snippet');
    sn.append(document.createTextNode(snippet.before), el('mark', null, snippet.hit), document.createTextNode(snippet.after));
    row.appendChild(sn);
  }
  row.addEventListener('click', () => openResult(r, jumpQuery));
  return row;
}

let resultsQueued = false;

function renderResults() {
  if (resultsQueued) {
    return;
  }
  resultsQueued = true;
  requestAnimationFrame(() => {
    resultsQueued = false;
    const q = searchInput.value.trim();
    resultsEl.textContent = '';
    if (!q) {
      return;
    }
    if (bodySearch && bodySearch.query === q) {
      renderBodyResults();
    } else {
      renderTitleResults(q);
    }
  });
}

function renderTitleResults(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matched = allSessions.filter((s) => {
    const project = projectOf(s.projectPath);
    const hay = `${s.title} ${project ? project.name : ''}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
  resultsEl.appendChild(el('div', 'results-head', `タイトル一致 ${matched.length} 件 ・ Enter で本文も検索`));
  for (const s of matched.slice(0, RESULT_LIMIT)) {
    resultsEl.appendChild(resultRow(s, null, 0));
  }
  if (matched.length > RESULT_LIMIT) {
    resultsEl.appendChild(el('div', 'results-head', `先頭 ${RESULT_LIMIT} 件のみ表示。条件を絞ってください`));
  }
}

function renderBodyResults() {
  const b = bodySearch;
  const head = el('div', 'results-head');
  if (b.error) {
    head.textContent = `検索に失敗しました: ${b.error}`;
  } else if (b.finished) {
    head.textContent = `本文検索 完了: ${b.hits.length} 件`;
  } else {
    head.textContent = `本文検索中… ${b.progress.done}/${b.progress.total} ・ ${b.hits.length} 件`;
    const stop = el('button', null, '中止');
    stop.addEventListener('click', () => {
      window.api.cancelSearch();
      b.finished = true;
      renderResults();
    });
    head.appendChild(stop);
  }
  resultsEl.appendChild(head);
  const sorted = [...b.hits].sort((x, y) => y.lastModified - x.lastModified);
  for (const r of sorted.slice(0, RESULT_LIMIT)) {
    resultsEl.appendChild(resultRow(r, r.snippet, r.count, b.query));
  }
  if (b.finished && b.hits.length === 0 && !b.error) {
    resultsEl.appendChild(el('div', 'results-head', '見つかりませんでした'));
  }
}

window.api.onSearchEvent((ev) => {
  if (!bodySearch || ev.searchId !== bodySearch.id) {
    return;
  }
  if (ev.type === 'hit') {
    bodySearch.hits.push(ev.result);
  } else if (ev.type === 'progress') {
    bodySearch.progress = { done: ev.done, total: ev.total };
  } else if (ev.type === 'done') {
    bodySearch.finished = true;
  } else if (ev.type === 'error') {
    bodySearch.finished = true;
    bodySearch.error = ev.message;
  }
  renderResults();
});

searchInput.addEventListener('focus', () => {
  ensureAllSessions(false).then(renderResults);
});

searchInput.addEventListener('input', async () => {
  cancelBodySearch();
  const q = searchInput.value.trim();
  if (!q) {
    resultsEl.hidden = true;
    resultsEl.textContent = '';
    projectsEl.hidden = false;
    return;
  }
  projectsEl.hidden = true;
  resultsEl.hidden = false;
  renderResults();
  await ensureAllSessions(false);
  renderResults();
});

searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (searchInput.value) {
      exitSearch();
    } else {
      searchInput.blur();
    }
  } else if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    const q = searchInput.value.trim();
    if (!q) {
      return;
    }
    cancelBodySearch();
    bodySearch = { id: ++searchSeq, query: q, hits: [], progress: { done: 0, total: 0 }, finished: false };
    window.api.startSearch({ searchId: bodySearch.id, query: q });
    renderResults();
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

// ---- ブランチ名の表示 ----
// 5 秒ごとに全プロジェクトのブランチを読み直し、変わったときだけ描き直す
// （Unity や別の窓でブランチを切り替えても反映される。.git/HEAD を読むだけなので軽い）
async function refreshBranches() {
  const paths = [...projects, ...cursorProjects].map((p) => p.path);
  try {
    const result = await window.api.getBranches(paths);
    if (JSON.stringify(result) !== JSON.stringify(branches)) {
      branches = result;
      renderChrome();
    }
  } catch (e) {
    // 取れなければ、前回の表示のまま
  }
}
setInterval(refreshBranches, 5000);

// ---- 起動 ----
(async () => {
  refreshUsage(true);
  projects = await window.api.listProjects();
  cursorProjects = await window.api.listCursorProjects();
  await refreshBranches();
  renderChrome();

  // 前回開いていたタブを復元する
  const saved = await window.api.loadState();
  let activeTab = null;
  for (const entry of saved.tabs || []) {
    const project = (entry.agent === 'cursor' ? cursorProjects : projects).find((p) => p.path === entry.projectPath);
    if (!project) {
      continue;
    }
    const tab = newTab(project, { sessionId: entry.sessionId, title: entry.title, model: entry.model, permissionMode: entry.permissionMode, agent: entry.agent }, { activateNow: false });
    if (entry.sessionId === saved.activeSessionId) {
      activeTab = tab;
    }
  }
  stateReady = true;
  if (!activeTab && tabs.size > 0) {
    activeTab = [...tabs.values()][tabs.size - 1];
  }
  if (activeTab) {
    activate(activeTab.id);
  } else {
    renderChrome();
  }
})();
