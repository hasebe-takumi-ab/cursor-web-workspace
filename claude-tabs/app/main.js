const { app, BrowserWindow, ipcMain, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Finder / Dock から起動すると PATH が最小限になり、~/.claude の hooks 等が node などを
// 見つけられなくなるため、よく使うインストール先を補う
const EXTRA_PATHS = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')];
process.env.PATH = [...EXTRA_PATHS, ...(process.env.PATH || '').split(':')].filter((p, i, a) => p && a.indexOf(p) === i).join(':');

const CONFIG_DIR = path.join(os.homedir(), '.claude-tabs');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

const UNITY_ROOT = path.join(os.homedir(), 'Unity');
const DEFAULT_CONFIG = {
  projects: [
    { name: 'eternal_unity', path: path.join(UNITY_ROOT, 'eternal_unity'), color: '#e74c3c' },
    { name: 'eternal_unity_2', path: path.join(UNITY_ROOT, 'eternal_unity_2'), color: '#e67e22' },
    { name: 'eternal_unity_3', path: path.join(UNITY_ROOT, 'eternal_unity_3'), color: '#2ecc71' },
    { name: 'eternal_unity_4', path: path.join(UNITY_ROOT, 'eternal_unity_4'), color: '#3498db' },
    { name: 'eternal_unity_5', path: path.join(UNITY_ROOT, 'eternal_unity_5'), color: '#9b59b6' },
  ],
};

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2));
    return DEFAULT_CONFIG;
  }
}

// tabId -> { abort: AbortController, pending: Map<permissionId, resolve> }
const runs = new Map();

async function runChat(sender, { tabId, cwd, sessionId, text, model }) {
  if (runs.has(tabId)) {
    return;
  }
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  const abort = new AbortController();
  const run = { abort, pending: new Map() };
  runs.set(tabId, run);

  const send = (ev) => {
    if (!sender.isDestroyed()) {
      sender.send('chat:event', { tabId, ...ev });
    }
  };

  const canUseTool = (toolName, input, opts) =>
    new Promise((resolve) => {
      const id = crypto.randomUUID();
      const finish = (result) => {
        run.pending.delete(id);
        resolve(result);
      };
      run.pending.set(id, { finish, suggestions: opts.suggestions, input });
      opts.signal.addEventListener('abort', () => {
        if (!run.pending.has(id)) {
          return;
        }
        finish({ behavior: 'deny', message: '中断されました' });
        send({ type: 'permissionCancelled', id });
      });
      send({ type: 'permission', id, toolName, input, title: opts.title, description: opts.description });
    });

  try {
    const q = query({
      prompt: text,
      options: {
        cwd,
        resume: sessionId || undefined,
        // 空なら指定しない（CLI の既定モデルを使う）
        ...(model ? { model } : {}),
        abortController: abort,
        includePartialMessages: true,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        canUseTool,
        // 動作確認時のみ、既存の許可設定を読まず、必ず権限確認が出る状態にする
        ...(process.env.CLAUDE_TABS_SELFTEST_CWD ? { settingSources: [] } : {}),
      },
    });
    // 直前のアシスタントメッセージの本文を逐次配信で送ったか（/context などは完成済みで 1 回だけ返る）
    let streamedText = false;
    for await (const msg of q) {
      if (msg.type === 'system' && msg.subtype === 'init') {
        send({ type: 'session', sessionId: msg.session_id, model: msg.model });
      } else if (msg.type === 'stream_event') {
        const ev = msg.event;
        if (!msg.parent_tool_use_id && ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          streamedText = true;
          send({ type: 'text', text: ev.delta.text });
        }
      } else if (msg.type === 'assistant') {
        if (!msg.parent_tool_use_id) {
          for (const block of msg.message.content) {
            if (block.type === 'tool_use') {
              send({ type: 'tool', name: block.name, input: block.input });
            } else if (block.type === 'text' && !streamedText && block.text) {
              send({ type: 'text', text: block.text });
            }
          }
          streamedText = false;
        }
      } else if (msg.type === 'result') {
        send({
          type: 'result',
          isError: !!msg.is_error,
          subtype: msg.subtype,
          cost: msg.total_cost_usd,
          errors: msg.errors,
        });
      }
    }
  } catch (e) {
    if (!abort.signal.aborted) {
      send({ type: 'error', message: String((e && e.message) || e) });
    }
  } finally {
    runs.delete(tabId);
    send({ type: 'done', aborted: abort.signal.aborted });
  }
}

function getProjects() {
  // 動作確認時は、指定フォルダだけをプロジェクトにする。
  // CLAUDE_TABS_SELFTEST_PROJECTS=config のときは設定ファイルの本物のプロジェクトを使う（読み取り専用の確認用）
  if (process.env.CLAUDE_TABS_SELFTEST_CWD && process.env.CLAUDE_TABS_SELFTEST_PROJECTS !== 'config') {
    return [{ name: 'selftest', path: process.env.CLAUDE_TABS_SELFTEST_CWD, color: '#888888' }];
  }
  return loadConfig().projects;
}

ipcMain.handle('projects:list', () => getProjects());

// ---- スラッシュコマンド補完 ----
// このアプリで意味がない、または動作未確認で副作用がありうるコマンドは候補から隠す
const HIDDEN_COMMANDS = new Set([
  'clear', 'model', 'rename', 'color', 'fast', 'heapdump', 'import', '__remote-workflow', 'workflow-launch-exec',
  'list-agents', 'agents',
  // 実際に送って確認していない。設定変更・権限付与などの副作用がありうるため隠す
  'autocompact', 'focus', 'insights', 'skill-doctor', 'usage-credits', 'extra-usage', 'reload-plugins',
  'reload-skills', 'design-consent', 'design-revoke', 'team-onboarding', 'auto-mode-setup',
]);
const COMMANDS_TTL_MS = 60 * 1000;
// cwd -> { at, promise }
const commandsCache = new Map();

async function fetchCommands(cwd) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  // 何も送らない（待ち続ける）プロンプトで起動し、コマンド一覧だけ取得して閉じる
  async function* idle() {
    await new Promise(() => {});
  }
  const q = query({ prompt: idle(), options: { cwd } });
  try {
    const commands = await q.supportedCommands();
    return commands
      .map((c) => ({
        name: String(c.name).replace(/^\//, ''),
        description: c.description || '',
        argumentHint: c.argumentHint || '',
        aliases: (c.aliases || []).map((a) => String(a).replace(/^\//, '')),
      }))
      .filter((c) => !HIDDEN_COMMANDS.has(c.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  } finally {
    q.close();
  }
}

ipcMain.handle('commands:list', async (_e, cwd) => {
  const cached = commandsCache.get(cwd);
  if (cached && Date.now() - cached.at < COMMANDS_TTL_MS) {
    return cached.promise;
  }
  const promise = fetchCommands(cwd).catch(() => {
    commandsCache.delete(cwd);
    return [];
  });
  commandsCache.set(cwd, { at: Date.now(), promise });
  return promise;
});

// ---- 通知 / Dock バッジ ----
const SELFTEST = !!process.env.CLAUDE_TABS_SELFTEST_CWD;

// レンダラー側が「今ユーザーが見ていない会話」と判断したときだけ呼ばれる
ipcMain.on('notify', (e, { tabId, kind, title, body }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (SELFTEST) {
    console.log('[notify]', kind, '|', title, '|', body);
  }
  if (!win) {
    return;
  }
  if (kind === 'waiting' && !win.isFocused() && app.dock) {
    app.dock.bounce('informational');
  }
  if (!Notification.isSupported()) {
    return;
  }
  const n = new Notification({ title, body });
  n.on('click', () => {
    if (win.isMinimized()) {
      win.restore();
    }
    win.show();
    win.focus();
    if (!win.webContents.isDestroyed()) {
      win.webContents.send('app:focusTab', tabId);
    }
  });
  n.show();
});

ipcMain.on('badge:set', (_e, count) => {
  if (SELFTEST) {
    console.log('[badge]', count);
  }
  if (app.dock) {
    app.dock.setBadge(count > 0 ? String(count) : '');
  }
});

// ---- 履歴 ----
ipcMain.handle('sessions:list', async (_e, dir) => {
  const { listSessions } = await import('@anthropic-ai/claude-agent-sdk');
  // 注意: includeProgrammatic は既定(true)のまま。このアプリの会話は sdk-ts 扱いのため除外すると消える
  const list = await listSessions({ dir, limit: 40, includeWorktrees: false });
  return list.map((s) => ({
    sessionId: s.sessionId,
    title: s.customTitle || s.summary || s.firstPrompt || '(無題)',
    lastModified: s.lastModified,
    gitBranch: s.gitBranch || '',
  }));
});

// 全プロジェクトの会話一覧（検索用。件数の上限なし）
async function listAllSessions() {
  const { listSessions } = await import('@anthropic-ai/claude-agent-sdk');
  const out = [];
  for (const project of getProjects()) {
    try {
      const list = await listSessions({ dir: project.path, includeWorktrees: false });
      for (const s of list) {
        out.push({
          projectPath: project.path,
          sessionId: s.sessionId,
          title: s.customTitle || s.summary || s.firstPrompt || '(無題)',
          lastModified: s.lastModified,
        });
      }
    } catch {
      // 履歴が読めないプロジェクトは飛ばす
    }
  }
  out.sort((a, b) => b.lastModified - a.lastModified);
  return out;
}

ipcMain.handle('sessions:listAll', () => listAllSessions());

// 動作確認時のみ環境変数で小さくできる（省略された履歴の読み直しを試すため）
const HISTORY_MAX_ITEMS = Number(process.env.CLAUDE_TABS_SELFTEST_HISTORY_MAX) || 300;
const INJECTED_TAG_PATTERN = /<(ide_[a-z_]+|system-reminder|command-[a-z-]+|local-command-[a-z-]+)>[\s\S]*?<\/\1>/g;

function extractText(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n');
  }
  return '';
}

ipcMain.handle('sessions:messages', async (_e, { dir, sessionId, full }) => {
  const { getSessionMessages } = await import('@anthropic-ai/claude-agent-sdk');
  const messages = await getSessionMessages(sessionId, { dir });
  const items = [];
  let lastModel = ''; // この会話で最後に使われたモデル ID（履歴に記録されている）
  for (const m of messages) {
    if (m.parent_tool_use_id || !m.message) {
      continue;
    }
    if (m.type === 'assistant' && typeof m.message.model === 'string' && m.message.model && !m.message.model.startsWith('<')) {
      lastModel = m.message.model;
    }
    const content = m.message.content;
    if (m.type === 'user') {
      const text = extractText(content).replace(INJECTED_TAG_PATTERN, '').trim();
      if (text) {
        items.push({ role: 'user', text });
      }
    } else if (m.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block.type === 'text' && block.text && block.text.trim()) {
          items.push({ role: 'assistant', text: block.text });
        } else if (block.type === 'tool_use') {
          items.push({ role: 'tool', name: block.name, input: block.input });
        }
      }
    }
  }
  const truncated = !full && items.length > HISTORY_MAX_ITEMS;
  return { items: truncated ? items.slice(-HISTORY_MAX_ITEMS) : items, truncated, model: lastModel };
});

// ---- 本文検索 ----
const SNIPPET_BEFORE = 30;
const SNIPPET_AFTER = 60;
const SEARCH_CONCURRENCY = 4;

function cleanForSearch(text) {
  return text.replace(INJECTED_TAG_PATTERN, '').replace(/\s+/g, ' ').trim();
}

// 1 つの会話の、ユーザー発言と Claude の返答テキストから検索する（ツール実行結果は対象外）
async function searchSession(getSessionMessages, session, needle) {
  const messages = await getSessionMessages(session.sessionId, { dir: session.projectPath });
  let count = 0;
  let snippet = null;
  for (const m of messages) {
    if (m.parent_tool_use_id || !m.message || (m.type !== 'user' && m.type !== 'assistant')) {
      continue;
    }
    const text = cleanForSearch(extractText(m.message.content));
    if (!text) {
      continue;
    }
    const lower = text.toLowerCase();
    let idx = lower.indexOf(needle);
    while (idx !== -1) {
      count++;
      if (!snippet) {
        const start = Math.max(0, idx - SNIPPET_BEFORE);
        const end = idx + needle.length + SNIPPET_AFTER;
        snippet = {
          before: (start > 0 ? '…' : '') + text.slice(start, idx),
          hit: text.slice(idx, idx + needle.length),
          after: text.slice(idx + needle.length, end) + (end < text.length ? '…' : ''),
        };
      }
      idx = lower.indexOf(needle, idx + needle.length);
    }
  }
  return count > 0 ? { count, snippet } : null;
}

let currentSearch = null; // { cancelled: boolean }

ipcMain.on('search:start', async (e, { searchId, query }) => {
  if (currentSearch) {
    currentSearch.cancelled = true;
  }
  const search = { cancelled: false };
  currentSearch = search;
  const send = (ev) => {
    if (!search.cancelled && !e.sender.isDestroyed()) {
      e.sender.send('search:event', { searchId, ...ev });
    }
  };
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) {
    return;
  }
  try {
    const { getSessionMessages } = await import('@anthropic-ai/claude-agent-sdk');
    const sessions = await listAllSessions();
    const total = sessions.length;
    const queue = [...sessions];
    let done = 0;
    let hits = 0;
    send({ type: 'progress', done, total, hits });
    const worker = async () => {
      while (!search.cancelled) {
        const session = queue.shift();
        if (!session) {
          return;
        }
        try {
          const found = await searchSession(getSessionMessages, session, needle);
          if (found) {
            hits++;
            send({ type: 'hit', result: { ...session, ...found } });
          }
        } catch {
          // 読めない会話は飛ばす
        }
        done++;
        send({ type: 'progress', done, total, hits });
        // 重い読み込みが続いても画面が固まらないよう、毎回イベントループに処理を返す
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    await Promise.all(Array.from({ length: SEARCH_CONCURRENCY }, worker));
    send({ type: 'done', hits });
  } catch (err) {
    send({ type: 'error', message: String((err && err.message) || err) });
  } finally {
    if (currentSearch === search) {
      currentSearch = null;
    }
  }
});

ipcMain.on('search:cancel', () => {
  if (currentSearch) {
    currentSearch.cancelled = true;
  }
});

// ---- 開いているタブの保存 / 復元 ----
// 動作確認(セルフテスト)中は本物の状態ファイルを汚さないよう別ファイルを使う
const STATE_PATH = path.join(CONFIG_DIR, process.env.CLAUDE_TABS_SELFTEST_CWD ? 'state.selftest.json' : 'state.json');

ipcMain.handle('state:load', () => {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return { tabs: [], activeSessionId: null };
  }
});

ipcMain.on('state:save', (_e, state) => {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
});

ipcMain.on('chat:send', (e, payload) => {
  runChat(e.sender, payload);
});

ipcMain.on('chat:abort', (_e, tabId) => {
  const run = runs.get(tabId);
  if (run) {
    run.abort.abort();
  }
});

ipcMain.on('chat:permissionResponse', (_e, { tabId, id, decision, answers }) => {
  const run = runs.get(tabId);
  const entry = run && run.pending.get(id);
  if (!entry) {
    return;
  }
  if (decision === 'deny') {
    entry.finish({ behavior: 'deny', message: 'ユーザーが拒否しました' });
    return;
  }
  const result = { behavior: 'allow', updatedInput: entry.input };
  if (answers) {
    result.updatedInput = { ...entry.input, answers };
  }
  if (decision === 'allowAlways' && entry.suggestions) {
    result.updatedPermissions = entry.suggestions;
  }
  entry.finish(result);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    backgroundColor: '#1e1f22',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (ev, url) => {
    if (!url.startsWith('file://')) {
      ev.preventDefault();
      shell.openExternal(url);
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.CLAUDE_TABS_SELFTEST_CWD) {
    runSelfTest(win);
  }
}

// 動作確認用: CLAUDE_TABS_SELFTEST_CWD を指定すると、そのフォルダを唯一のプロジェクトとして
// 起動し、ファイル作成を依頼 → 権限カードを自動で許可 → 結果を標準出力に出して終了する。
function runSelfTest(win) {
  win.webContents.on('console-message', (e, level, message) => {
    console.log('[renderer]', (e && e.message) || message);
  });
  win.webContents.on('did-finish-load', async () => {
    const mode = process.env.CLAUDE_TABS_SELFTEST_MODE || 'write';
    const historyScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(800);
      document.querySelector('.history-toggle').click();
      await sleep(2000);
      const rows = [...document.querySelectorAll('.history-row')];
      console.log('history rows:', rows.length);
      for (const r of rows) {
        console.log('  row:', r.innerText.replace(/\\n/g, ' | '));
      }
      if (rows.length > 0) {
        rows[0].click();
        await sleep(2500);
      }
      console.log('tabs:', document.querySelectorAll('.tab').length);
      console.log('chip:', document.querySelector('#model-chip').innerText, '| tooltip:', document.querySelector('#model-chip').title.replace(/\\n/g, ' / '));
      console.log('--- chat text ---');
      console.log(document.querySelector('.chat.active').innerText);
    })()`;
    const restoreScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(3000);
      console.log('restored tabs:', [...document.querySelectorAll('.tab')].map((t) => t.innerText.trim()));
      const sendText = ${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_SEND || '')};
      if (sendText) {
        document.querySelector('#input').value = sendText;
        document.querySelector('#composer').requestSubmit();
        for (let i = 0; i < 90; i++) {
          await sleep(1000);
          if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
            break;
          }
        }
      }
      console.log('--- active chat text ---');
      console.log(document.querySelector('.chat.active').innerText);
    })()`;
    const writeScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(500);
      console.log('DOMPurify:', typeof DOMPurify, 'marked:', typeof marked);
      document.querySelector('.project-head button').click();
      document.querySelector('#input').value = 'selftest.txt というファイルを作成し、内容を hello にしてください。';
      document.querySelector('#composer').requestSubmit();
      let clicked = 0;
      for (let i = 0; i < 150; i++) {
        await sleep(1000);
        const allow = document.querySelector('.perm:not(.resolved) button.primary');
        if (allow) {
          clicked++;
          console.log('permission card found -> click allow');
          allow.click();
        }
        if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
          break;
        }
      }
      console.log('permission clicks:', clicked);
      console.log('--- chat text ---');
      console.log(document.querySelector('.chat.active').innerText);
    })()`;
    // 会話 1 で依頼を出した直後に、会話 2（新規タブ）へ移る。
    // → 会話 1 は「見られていない会話」になるので、許可待ち・完了の通知とバッジが出るはず
    const notifyScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(500);
      document.querySelector('.project-head button').click();
      document.querySelector('#input').value = 'selftest2.txt というファイルを作成し、内容を hi にしてください。';
      document.querySelector('#composer').requestSubmit();
      await sleep(300);
      document.querySelector('.project-head button').click();
      console.log('tabs:', document.querySelectorAll('.tab').length, '(active is the 2nd tab)');
      for (let i = 0; i < 150; i++) {
        await sleep(1000);
        const allow = document.querySelector('.perm:not(.resolved) button.primary');
        if (allow) {
          console.log('allow clicked (from a background tab)');
          allow.click();
        }
        if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
          break;
        }
      }
      await sleep(500);
      console.log('statuses:', [...document.querySelectorAll('.tab .status')].map((s) => s.className.replace('status ', '')));
    })()`;
    // モデル表示 / 切り替え: 新規タブ → Sonnet を選択 → 送信 → 実バージョン表示 → Haiku に変更（次回から）
    const modelScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const chip = () => document.querySelector('#model-chip');
      const pick = async (label) => {
        chip().click();
        await sleep(100);
        console.log('  menu:', [...document.querySelectorAll('.model-item')].map((r) => r.innerText.replace(/\\\\s+/g, ' ').trim()));
        [...document.querySelectorAll('.model-item')].find((r) => r.innerText.includes(label)).click();
        await sleep(100);
      };
      await sleep(500);
      document.querySelector('.project-head button').click();
      console.log('1. new tab        :', chip().innerText, '| disabled =', chip().disabled);
      await pick('Sonnet');
      console.log('2. picked Sonnet  :', chip().innerText);
      document.querySelector('#input').value = '1 とだけ返してください。';
      document.querySelector('#composer').requestSubmit();
      await sleep(200);
      console.log('3. while running  :', chip().innerText, '| disabled =', chip().disabled);
      for (let i = 0; i < 90; i++) {
        await sleep(1000);
        if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
          break;
        }
      }
      console.log('4. after reply    :', chip().innerText, '| disabled =', chip().disabled);
      await pick('Haiku');
      console.log('5. picked Haiku   :', chip().innerText);
      document.querySelector('#input').value = '2 とだけ返してください。';
      document.querySelector('#composer').requestSubmit();
      for (let i = 0; i < 90; i++) {
        await sleep(1000);
        if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
          break;
        }
      }
      console.log('6. after 2nd reply:', chip().innerText);
      chip().click();
      await sleep(100);
      console.log('7. final menu     :', [...document.querySelectorAll('.model-item')].map((r) => r.innerText.replace(/\\\\s+/g, ' ').trim()));
    })()`;
    // 検索: タイトル検索 → Enter で本文検索 → 最初の結果をクリックしてタブで開く → Esc で戻る
    const searchScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const q = ${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_QUERY || 'マスタ')};
      const input = document.querySelector('#search');
      const rows = () => [...document.querySelectorAll('#results .result')];
      const head = () => (document.querySelector('#results .results-head') || {}).innerText;
      await sleep(800);
      input.focus();
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(1500);
      console.log('[title search] head:', head(), '| rows:', rows().length, '| projects hidden:', document.querySelector('#projects').hidden);
      const t0 = Date.now();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      for (let i = 0; i < 180; i++) {
        await sleep(500);
        if ((head() || '').includes('完了') || (head() || '').includes('失敗')) {
          break;
        }
      }
      console.log('[body search] took', Math.round((Date.now() - t0) / 1000) + 's | head:', head(), '| rows:', rows().length);
      for (const r of rows().slice(0, 3)) {
        console.log('   -', r.innerText.replace(/\\n/g, ' | ').slice(0, 220));
      }
      if (rows().length > 0) {
        rows()[0].click();
        await sleep(2500);
        console.log('[open] tabs:', [...document.querySelectorAll('.tab')].map((t) => t.innerText.replace(/\\n/g, ' ').trim()));
      }
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(300);
      console.log('[esc] results hidden:', document.querySelector('#results').hidden, '| projects visible:', !document.querySelector('#projects').hidden, '| input:', JSON.stringify(input.value));
    })()`;
    // ヒットジャンプ: 本文検索 → 最初の結果を開く → ヒットバーと現在のヒットの位置を確認 → ▼ で次へ → × で消す
    const jumpScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const q = ${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_QUERY || 'マスタ')};
      const input = document.querySelector('#search');
      await sleep(800);
      input.focus();
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      for (let i = 0; i < 120; i++) {
        await sleep(500);
        const h = (document.querySelector('#results .results-head') || {}).innerText || '';
        if (h.includes('完了')) {
          break;
        }
      }
      const first = document.querySelector('#results .result');
      console.log('first result:', first ? first.innerText.replace(/\\n/g, ' | ').slice(0, 120) : '(none)');
      first.click();
      await sleep(3500);
      const bar = document.querySelector('#hitbar');
      const chat = document.querySelector('.chat.active');
      const info = () => {
        const cur = chat.querySelector('mark.hit.current');
        if (!cur) {
          return 'no current mark';
        }
        const a = cur.getBoundingClientRect();
        const c = chat.getBoundingClientRect();
        return 'current mark visible in view: ' + (a.top >= c.top && a.bottom <= c.bottom) + ' (text: ' + cur.textContent + ')';
      };
      console.log('hitbar:', bar.hidden ? '(hidden)' : bar.innerText.replace(/\\n/g, ' '));
      console.log('marks in DOM:', chat.querySelectorAll('mark.hit').length, '| messages in DOM:', chat.querySelectorAll('.msg').length, '| scrolled:', Math.round(chat.scrollTop) + '/' + chat.scrollHeight);
      console.log(info());
      const buttons = [...bar.querySelectorAll('button')];
      if (buttons.length >= 3) {
        buttons[1].click();
        await sleep(300);
        console.log('after ▼ :', bar.innerText.replace(/\\n/g, ' '), '|', info());
        buttons[buttons.length - 1].click();
        await sleep(300);
        console.log('after × : hitbar hidden =', bar.hidden, '| marks left:', chat.querySelectorAll('mark.hit').length);
      }
    })()`;
    // スラッシュ補完: タブを開き、「/」→「/dee」→ Tab → ↓ → Esc の挙動を確認する（送信はしない）
    const slashScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const input = document.querySelector('#input');
      const menu = document.querySelector('#slash-menu');
      const typeText = async (v) => {
        input.focus();
        input.value = v;
        input.setSelectionRange(v.length, v.length);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
      };
      const key = (k, extra) => input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...(extra || {}) }));
      const names = () => [...menu.querySelectorAll('.slash-item .name')].map((n) => n.textContent);
      const state = (label) => console.log('[' + label + '] open:', !menu.hidden, '| count:', menu.querySelectorAll('.slash-item').length, '| top5:', names().slice(0, 5).join(' '), '| input:', JSON.stringify(input.value));
      await sleep(800);
      document.querySelector('.project-head button').click();
      await sleep(300);
      const t0 = Date.now();
      await typeText('/');
      for (let i = 0; i < 40 && menu.querySelectorAll('.slash-item').length === 0; i++) {
        await sleep(100);
      }
      console.log('first load took ~' + (Date.now() - t0) + 'ms');
      state('/');
      console.log('has terminal-only (clear/model/config):', names().filter((n) => ['/clear', '/model', '/config'].includes(n)));
      await typeText('/dee');
      state('/dee');
      key('Tab');
      await sleep(100);
      state('after Tab');
      await typeText('/co');
      state('/co');
      key('ArrowDown');
      await sleep(50);
      console.log('selected after ↓:', menu.querySelector('.selected .name').textContent);
      key('Escape');
      await sleep(50);
      state('after Esc');
      await typeText('/zzzqq');
      state('/zzzqq');
      key('Enter');
      await sleep(50);
      console.log('Enter w/o candidates leaves input:', JSON.stringify(input.value));
      await typeText('hello /dee');
      state('mid-text slash');
      await typeText('/dee');
      key('Enter');
      await sleep(100);
      state('after Enter');
      console.log('messages sent:', document.querySelectorAll('.chat.active .msg').length);
      // 使用回数順: /deep-review-local を一度選ぶと、次の /dee で先頭に来る（確認後に記録は消す）
      await typeText('/dee');
      key('ArrowDown');
      key('ArrowDown');
      await sleep(50);
      console.log('picking:', menu.querySelector('.selected .name').textContent);
      key('Tab');
      await typeText('/dee');
      state('/dee after usage');
      localStorage.removeItem('claude-tabs.slashUsage');
    })()`;
    // 任意の文面を新規タブから送り、画面に出た本文を表示する（CLAUDE_TABS_SELFTEST_SEND、カンマ区切りで複数可）
    const cmdScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(800);
      document.querySelector('.project-head button').click();
      for (const text of ${JSON.stringify((process.env.CLAUDE_TABS_SELFTEST_SEND || '/context').split('|'))}) {
        document.querySelector('#input').value = text;
        document.querySelector('#composer').requestSubmit();
        await sleep(500);
        for (let i = 0; i < 90; i++) {
          await sleep(1000);
          if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
            break;
          }
        }
      }
      console.log('--- chat text ---');
      console.log(document.querySelector('.chat.active').innerText.slice(0, 1500));
    })()`;
    const script = { cmd: cmdScript, slash: slashScript, history: historyScript, restore: restoreScript, write: writeScript, notify: notifyScript, model: modelScript, search: searchScript, jump: jumpScript }[mode];
    try {
      await win.webContents.executeJavaScript(script);
    } catch (err) {
      console.log('selftest error', err);
    }
    app.quit();
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  app.quit();
});
