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
  // Cursor のエージェント（agent CLI）で使うプロジェクト
  cursorProjects: [
    { name: 'eternal_tools', path: path.join(UNITY_ROOT, 'eternal_tools'), color: '#16a085' },
    { name: 'cursor-web-workspace', path: path.join(UNITY_ROOT, 'cursor-web-workspace'), color: '#f1c40f' },
  ],
};

function loadConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    // 後から増えた項目が無い設定ファイルには、既定値を足して書き戻す（利用者が編集しやすいように）
    if (!config.cursorProjects) {
      config.cursorProjects = DEFAULT_CONFIG.cursorProjects;
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
    }
    return config;
  } catch {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2));
    return DEFAULT_CONFIG;
  }
}

// tabId -> { abort: AbortController, pending: Map<permissionId, resolve> }
const runs = new Map();

// 画像つきの送信用に、1 通のユーザーメッセージを返す入力。結果が出るまで閉じない（権限確認の応答に必要）
function imagePrompt(text, images, finished) {
  return (async function* () {
    yield {
      type: 'user',
      parent_tool_use_id: null,
      session_id: '',
      message: {
        role: 'user',
        content: [
          { type: 'text', text },
          ...images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } })),
        ],
      },
    };
    await finished;
  })();
}

async function runChat(sender, { tabId, cwd, sessionId, text, model, images, permissionMode }) {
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

  let finish = () => {};
  const finished = new Promise((resolve) => {
    finish = resolve;
  });
  try {
    const q = query({
      prompt: images && images.length > 0 ? imagePrompt(text, images, finished) : text,
      options: {
        cwd,
        resume: sessionId || undefined,
        // 空なら指定しない（CLI の既定モデルを使う）
        ...(model ? { model } : {}),
        abortController: abort,
        includePartialMessages: true,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        canUseTool,
        // 'auto' は分類器が権限確認を自動で判断する。'default' は毎回確認する
        ...(['auto', 'acceptEdits'].includes(permissionMode) ? { permissionMode } : {}),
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
        finish();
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
    finish();
    runs.delete(tabId);
    send({ type: 'done', aborted: abort.signal.aborted });
  }
}

// ---- Cursor のエージェント（agent CLI） ----
const AGENT_BIN = path.join(os.homedir(), '.local', 'bin', 'agent');

// agent の tool_call を、画面が読める { name, input } にする
function cursorToolEvent(toolCall) {
  const key = Object.keys(toolCall || {}).find((k) => k.endsWith('ToolCall'));
  if (!key) {
    return null;
  }
  const args = (toolCall[key] && toolCall[key].args) || {};
  if (key === 'editToolCall') {
    return { name: 'Edit', input: { file_path: args.path } };
  }
  if (key === 'readToolCall') {
    return { name: 'Read', input: { file_path: args.path } };
  }
  if (key === 'shellToolCall') {
    return { name: 'Bash', input: { command: args.command } };
  }
  return { name: key.replace(/ToolCall$/, ''), input: args };
}

const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

async function runCursor(sender, { tabId, cwd, sessionId, text, images }) {
  if (runs.has(tabId)) {
    return;
  }
  const abort = new AbortController();
  const run = { abort, pending: new Map() };
  runs.set(tabId, run);
  const send = (ev) => {
    if (!sender.isDestroyed()) {
      sender.send('chat:event', { tabId, ...ev });
    }
  };

  // agent は文字の指示しか受け取れないので、画像は一時ファイルに保存し、そのパスを指示に添える
  const imageFiles = [];
  try {
    if (!fs.existsSync(AGENT_BIN)) {
      send({ type: 'error', message: 'Cursor の agent が見つかりません（~/.local/bin/agent）。curl https://cursor.com/install -fsS | bash で入れ、agent login でログインしてください。' });
      return;
    }
    const args = ['-p', '--output-format', 'stream-json', '--stream-partial-output', '--trust'];
    if (sessionId) {
      args.push('--resume', sessionId);
    }
    let prompt = text;
    if (images && images.length > 0) {
      const dir = path.join(os.tmpdir(), 'claude-tabs-images');
      fs.mkdirSync(dir, { recursive: true });
      for (const img of images) {
        const file = path.join(dir, `${crypto.randomUUID()}.${IMAGE_EXT[img.mediaType] || 'png'}`);
        fs.writeFileSync(file, Buffer.from(img.data, 'base64'));
        imageFiles.push(file);
      }
      prompt += `\n\n添付画像（このファイルを見てください）:\n${imageFiles.map((f) => `- ${f}`).join('\n')}`;
    }
    args.push(prompt);
    const { spawn } = require('child_process');
    const child = spawn(AGENT_BIN, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    abort.signal.addEventListener('abort', () => child.kill('SIGTERM'));
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    // 1 文字ずつ流れる assistant（timestamp_ms 付き）を表示し、最後に来る同じ本文の完成版は捨てる
    let streamedText = false;
    let sawResult = false;
    const handle = (msg) => {
      if (msg.type === 'system' && msg.subtype === 'init') {
        send({ type: 'session', sessionId: msg.session_id, model: msg.model });
      } else if (msg.type === 'assistant') {
        const content = (msg.message && msg.message.content) || [];
        const body = content.filter((b) => b.type === 'text').map((b) => b.text).join('');
        if (msg.timestamp_ms !== undefined) {
          streamedText = true;
          send({ type: 'text', text: body });
        } else {
          if (!streamedText && body) {
            send({ type: 'text', text: body });
          }
          streamedText = false;
        }
      } else if (msg.type === 'tool_call' && msg.subtype === 'started') {
        const ev = cursorToolEvent(msg.tool_call);
        if (ev) {
          send({ type: 'tool', ...ev });
        }
      } else if (msg.type === 'result') {
        sawResult = true;
        send({ type: 'result', isError: !!msg.is_error, subtype: msg.subtype, errors: msg.is_error ? [msg.result || ''] : [] });
      }
    };

    let buffer = '';
    child.stdout.on('data', (d) => {
      buffer += d.toString();
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          try {
            handle(JSON.parse(line));
          } catch {
            // JSON でない行（警告など）は無視する
          }
        }
      }
    });
    const code = await new Promise((resolve) => {
      child.on('error', (e) => {
        stderr += String(e.message || e);
        resolve(-1);
      });
      child.on('close', resolve);
    });
    if (!abort.signal.aborted && !sawResult) {
      send({ type: 'error', message: `agent が終了しました（コード ${code}）\n${stderr.trim().slice(0, 500)}` });
    }
  } finally {
    for (const file of imageFiles) {
      fs.rm(file, { force: true }, () => {});
    }
    runs.delete(tabId);
    send({ type: 'done', aborted: abort.signal.aborted });
  }
}

function getCursorProjects() {
  // 動作確認時は、指定フォルダだけを Cursor 用プロジェクトにする（config 指定なら設定ファイルのもの）
  if (process.env.CLAUDE_TABS_SELFTEST_CWD && process.env.CLAUDE_TABS_SELFTEST_PROJECTS !== 'config') {
    return [{ name: 'selftest-cursor', path: process.env.CLAUDE_TABS_SELFTEST_CWD, color: '#888888' }];
  }
  return loadConfig().cursorProjects;
}

// ---- ブランチ名 ----
// .git/HEAD を読むだけにして、git を起動しない（大きなリポジトリでも軽い）。
// worktree では .git がファイル（gitdir: <実体>）になっている
function readBranch(dir) {
  try {
    let gitDir = path.join(dir, '.git');
    if (fs.statSync(gitDir).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(gitDir, 'utf8'));
      if (!m) {
        return null;
      }
      gitDir = path.resolve(dir, m[1].trim());
    }
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*(.+)$/.exec(head);
    if (ref) {
      return ref[1].replace(/^refs\/heads\//, '');
    }
    // ブランチではなくコミットを直接見ている（detached HEAD）
    return /^[0-9a-f]{7,40}$/.test(head) ? `(${head.slice(0, 7)})` : null;
  } catch {
    return null;
  }
}

ipcMain.handle('git:branches', (_e, paths) => {
  const result = {};
  for (const p of paths) {
    const branch = readBranch(p);
    if (branch) {
      result[p] = branch;
    }
  }
  return result;
});

function getProjects() {
  // 動作確認時は、指定フォルダだけをプロジェクトにする。
  // CLAUDE_TABS_SELFTEST_PROJECTS=config のときは設定ファイルの本物のプロジェクトを使う（読み取り専用の確認用）
  if (process.env.CLAUDE_TABS_SELFTEST_CWD && process.env.CLAUDE_TABS_SELFTEST_PROJECTS !== 'config') {
    return [{ name: 'selftest', path: process.env.CLAUDE_TABS_SELFTEST_CWD, color: '#888888' }];
  }
  return loadConfig().projects;
}

ipcMain.handle('projects:list', () => getProjects());
ipcMain.handle('cursorProjects:list', () => getCursorProjects());

// ---- プロジェクトの Unity を前面に出す / 起動する ----
const UNITY_HUB_EDITORS = '/Applications/Unity/Hub/Editor';
const unityLaunching = new Map(); // projectPath -> Promise（二重起動の防止）

function normalizePath(p) {
  return path.resolve(p).replace(/\/+$/, '');
}

// 起動中の Unity エディタのうち、このプロジェクトを開いているものの { pid, batchmode } を返す
function findUnityProcess(projectPath) {
  const { execFileSync } = require('child_process');
  const out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const target = normalizePath(projectPath);
  for (const line of out.split('\n')) {
    if (!line.includes('/Unity.app/Contents/MacOS/Unity ')) {
      continue;
    }
    // 引数の大文字小文字は起動元で違う（-projectpath / -projectPath）。値は次の「 -オプション」まで
    const m = /^\s*(\d+)\s.*?\s-projectpath\s+(.+?)(?=\s-[A-Za-z]|$)/i.exec(line);
    if (m && normalizePath(m[2].trim()) === target) {
      return { pid: Number(m[1]), batchmode: /\s-batchmode(\s|$)/i.test(line) };
    }
  }
  return null;
}

function frontmostByPid(pid) {
  const { execFile } = require('child_process');
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`], (err, _stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || err.message).trim()));
      } else {
        resolve();
      }
    });
  });
}

function unityAppFor(projectPath) {
  const versionFile = path.join(projectPath, 'ProjectSettings', 'ProjectVersion.txt');
  const text = fs.readFileSync(versionFile, 'utf8');
  const m = /m_EditorVersion:\s*(\S+)/.exec(text);
  if (!m) {
    throw new Error('ProjectVersion.txt からエディタのバージョンが読み取れません');
  }
  const app = path.join(UNITY_HUB_EDITORS, m[1], 'Unity.app');
  if (!fs.existsSync(app)) {
    throw new Error(`Unity ${m[1]} が Hub に入っていません（${app}）`);
  }
  return app;
}

async function launchUnity(projectPath) {
  const app = unityAppFor(projectPath);
  const args = ['-n', '-a', app, '--args', '-projectpath', projectPath];
  if (process.env.CLAUDE_TABS_SELFTEST_UNITY_DRYRUN) {
    return { action: 'dryrun', command: `open ${args.join(' ')}` };
  }
  require('child_process').spawn('open', args, { detached: true, stdio: 'ignore' }).unref();
  // 起動して窓が出るまで待ち、出たら前面にする（最大 2 分）
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const proc = findUnityProcess(projectPath);
    if (proc) {
      await new Promise((r) => setTimeout(r, 3000));
      await frontmostByPid(proc.pid).catch(() => {});
      return { action: 'launched' };
    }
  }
  return { action: 'error', message: 'Unity を起動しましたが、2 分以内にプロセスが確認できませんでした' };
}

ipcMain.handle('unity:focus', async (_e, projectPath) => {
  try {
    const proc = findUnityProcess(projectPath);
    if (proc) {
      if (proc.batchmode) {
        return { action: 'error', message: 'このプロジェクトの Unity は -batchmode（画面なし）で動いています' };
      }
      await frontmostByPid(proc.pid);
      return { action: 'focused', pid: proc.pid };
    }
    if (!unityLaunching.has(projectPath)) {
      unityLaunching.set(projectPath, launchUnity(projectPath).finally(() => unityLaunching.delete(projectPath)));
    }
    return await unityLaunching.get(projectPath);
  } catch (e) {
    const message = String((e && e.message) || e);
    const hint = /not allowed|1743|assistive|オートメーション/i.test(message)
      ? '\nシステム設定 → プライバシーとセキュリティ → オートメーション で、このアプリが System Events を操作することを許可してください'
      : '';
    return { action: 'error', message: message + hint };
  }
});

// ---- 今月の使用量（Claude） ----
const USAGE_TTL_MS = 60 * 1000;
let usageCache = null; // { at, promise }
// 日ごとの累計額の記録。動作確認では本物の記録を汚さない
const USAGE_HISTORY_PATH = path.join(CONFIG_DIR, process.env.CLAUDE_TABS_SELFTEST_CWD ? 'usage-history.selftest.json' : 'usage-history.json');
const USAGE_HISTORY_DAYS = 40;

function localDateKey(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 月の累計額から「今日の使用量」を求める。
// 今日の使用量 = 現在の累計 − 昨日の最後に記録した累計。昨日の記録がなければ、今日の最初に取得した値を基準にする（partial）
function updateDailyUsage(used, now) {
  let history = { days: {} };
  try {
    history = JSON.parse(fs.readFileSync(USAGE_HISTORY_PATH, 'utf8'));
    history.days = history.days || {};
  } catch {
    // 記録がまだ無い
  }
  const today = localDateKey(now);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = localDateKey(yesterdayDate);

  const todayRecord = history.days[today] || { first: used, last: used };
  todayRecord.last = used;
  history.days[today] = todayRecord;

  let baseline = todayRecord.first;
  let partial = true;
  if (history.days[yesterday]) {
    baseline = history.days[yesterday].last;
    partial = false;
  }
  // 月が替わって累計が下がったときは、月初からの分として扱う
  if (used < baseline) {
    baseline = 0;
  }

  for (const key of Object.keys(history.days).sort().slice(0, -USAGE_HISTORY_DAYS)) {
    delete history.days[key];
  }
  try {
    fs.writeFileSync(USAGE_HISTORY_PATH, JSON.stringify(history, null, 2));
  } catch {
    // 記録できなくても表示は続ける
  }
  return { amount: used - baseline, partial };
}

// /usage の結果に付いてくる構造化データから、月の追加利用（金額の上限）を取り出す。
// 履歴に取得用の会話が混ざらないよう、専用フォルダで実行し、会話も保存しない
async function fetchUsage() {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  const cwd = path.join(CONFIG_DIR, 'usage-probe');
  fs.mkdirSync(cwd, { recursive: true });
  const q = query({ prompt: '/usage', options: { cwd, settingSources: [], persistSession: false } });
  try {
    for await (const msg of q) {
      const limits = msg.type === 'assistant' && msg.usage_report && msg.usage_report.rate_limits;
      const extra = limits && limits.extra_usage;
      if (extra && extra.is_enabled && typeof extra.used_credits === 'number' && typeof extra.monthly_limit === 'number') {
        // 金額は最小単位（USD ならセント）
        const used = extra.used_credits / 100;
        return {
          today: updateDailyUsage(used, new Date()),
          used,
          limit: extra.monthly_limit / 100,
          percent: typeof extra.utilization === 'number' ? extra.utilization : (extra.used_credits / extra.monthly_limit) * 100,
          currency: extra.currency || 'USD',
          at: Date.now(),
        };
      }
    }
  } finally {
    q.close();
  }
  return null;
}

ipcMain.handle('usage:get', async () => {
  if (usageCache && Date.now() - usageCache.at < USAGE_TTL_MS) {
    return usageCache.promise;
  }
  const promise = fetchUsage().catch(() => null);
  usageCache = { at: Date.now(), promise };
  return promise;
});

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

// ---- Cursor（agent CLI）の会話履歴 ----
// ~/.cursor/chats/<ハッシュ>/<会話ID>/ に meta.json（作業フォルダ・時刻）と store.db（SQLite）が保存されている。
// この形式は Cursor の内部のもの。形式が変わって読めなくなったら、エラーとして返して他の機能は止めない
const CURSOR_CHATS_DIR = path.join(os.homedir(), '.cursor', 'chats');

function findCursorChatDirs() {
  const out = [];
  let hashes = [];
  try {
    hashes = fs.readdirSync(CURSOR_CHATS_DIR);
  } catch {
    return out;
  }
  for (const hash of hashes) {
    let ids = [];
    try {
      ids = fs.readdirSync(path.join(CURSOR_CHATS_DIR, hash));
    } catch {
      continue;
    }
    for (const id of ids) {
      out.push({ id, dir: path.join(CURSOR_CHATS_DIR, hash, id) });
    }
  }
  return out;
}

function readCursorMeta(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  } catch {
    return null;
  }
}

// store.db の会話を、会話の順に { role, content } の配列で返す。
// meta テーブルの latestRootBlobId から、32 バイトの ID を子として辿る（子が JSON ならメッセージ）
function readCursorMessages(dir) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'store.db'), { readOnly: true });
  try {
    const row = db.prepare('select value from meta limit 1').get();
    const raw = row.value;
    const meta = JSON.parse(Buffer.isBuffer(raw) ? raw.toString() : Buffer.from(raw, 'hex').toString());
    const select = db.prepare('select data from blobs where id = ?');
    const blob = (id) => {
      const r = select.get(id);
      return r ? Buffer.from(r.data) : null;
    };
    const seen = new Set();
    const out = [];
    const walk = (id, depth) => {
      if (seen.has(id) || depth > 200) {
        return;
      }
      seen.add(id);
      const b = blob(id);
      if (!b) {
        return;
      }
      if (b[0] === 0x7b) {
        try {
          out.push(JSON.parse(b.toString()));
        } catch {
          // 読めないブロックは飛ばす
        }
        return;
      }
      for (let i = 0; i + 34 <= b.length; i++) {
        if (b[i] === 0x0a && b[i + 1] === 0x20) {
          const childId = b.subarray(i + 2, i + 34).toString('hex');
          if (blob(childId)) {
            walk(childId, depth + 1);
            i += 33;
          }
        }
      }
    };
    walk(meta.latestRootBlobId, 0);
    return out;
  } finally {
    db.close();
  }
}

// ユーザー発言から、Cursor が足した注記（日時・環境情報など）を除き、本文だけにする
function cursorUserText(content) {
  const text = typeof content === 'string'
    ? content
    : (content || []).filter((p) => p && p.type === 'text').map((p) => p.text).join('\n');
  const query = /<user_query>([\s\S]*?)<\/user_query>/.exec(text);
  if (query) {
    return query[1].trim();
  }
  return text.replace(/<([a-z_]+)>[\s\S]*?<\/\1>/g, '').trim();
}

const CURSOR_TOOL_NAMES = { Shell: 'Bash', Read: 'Read', Write: 'Edit', StrReplace: 'Edit', Edit: 'Edit', EditNotebook: 'Edit' };

function cursorItems(messages) {
  const items = [];
  for (const m of messages) {
    if (m.role === 'user') {
      const text = cursorUserText(m.content);
      // 環境情報だけのメッセージ（<user_info> など）は、除くと空になる
      if (text) {
        items.push({ role: 'user', text });
      }
    } else if (m.role === 'assistant') {
      if (typeof m.content === 'string') {
        if (m.content.trim()) {
          items.push({ role: 'assistant', text: m.content });
        }
        continue;
      }
      for (const part of m.content || []) {
        if (part.type === 'text' && part.text && part.text.trim()) {
          items.push({ role: 'assistant', text: part.text });
        } else if (part.type === 'tool-call') {
          const args = part.args || {};
          items.push({
            role: 'tool',
            name: CURSOR_TOOL_NAMES[part.toolName] || part.toolName,
            input: { file_path: args.path, command: args.command },
          });
        }
      }
    }
  }
  return items;
}

const cursorTitleCache = new Map(); // 会話ID@更新時刻 -> タイトル

// Cursor の会話に付けた名前は、Cursor 本体のデータには書かず、このアプリ専用のファイルに持つ
const CURSOR_TITLES_PATH = path.join(CONFIG_DIR, process.env.CLAUDE_TABS_SELFTEST_CWD ? 'cursor-titles.selftest.json' : 'cursor-titles.json');

function loadCursorTitles() {
  try {
    return JSON.parse(fs.readFileSync(CURSOR_TITLES_PATH, 'utf8'));
  } catch {
    return {};
  }
}

ipcMain.handle('cursorSessions:rename', (_e, { sessionId, title }) => {
  try {
    const titles = loadCursorTitles();
    titles[sessionId] = title;
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CURSOR_TITLES_PATH, JSON.stringify(titles, null, 2));
    return { ok: true };
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) };
  }
});

ipcMain.handle('cursorSessions:list', (_e, projectPath) => {
  const target = normalizePath(projectPath);
  const rows = [];
  for (const { id, dir } of findCursorChatDirs()) {
    const meta = readCursorMeta(dir);
    if (meta && meta.hasConversation && meta.cwd && normalizePath(meta.cwd) === target) {
      rows.push({ sessionId: id, dir, lastModified: meta.updatedAtMs || meta.createdAtMs || 0 });
    }
  }
  rows.sort((a, b) => b.lastModified - a.lastModified);
  const customTitles = loadCursorTitles();
  return rows.slice(0, 40).map((r) => {
    if (customTitles[r.sessionId]) {
      return { sessionId: r.sessionId, title: customTitles[r.sessionId], lastModified: r.lastModified, gitBranch: '' };
    }
    const key = `${r.sessionId}@${r.lastModified}`;
    if (!cursorTitleCache.has(key)) {
      let title = '(無題)';
      try {
        const first = cursorItems(readCursorMessages(r.dir)).find((i) => i.role === 'user');
        if (first) {
          title = first.text.replace(/\s+/g, ' ').slice(0, 40);
        }
      } catch {
        // 読めない会話は、無題のまま出す
      }
      cursorTitleCache.set(key, title);
    }
    return { sessionId: r.sessionId, title: cursorTitleCache.get(key), lastModified: r.lastModified, gitBranch: '' };
  });
});

ipcMain.handle('cursorSessions:messages', (_e, { sessionId, full }) => {
  const found = findCursorChatDirs().find((c) => c.id === sessionId);
  if (!found) {
    throw new Error('会話が見つかりません');
  }
  const items = cursorItems(readCursorMessages(found.dir));
  const truncated = !full && items.length > HISTORY_MAX_ITEMS;
  return { items: truncated ? items.slice(-HISTORY_MAX_ITEMS) : items, truncated, model: '' };
});

// 編集行のパスをクリックしたとき、ファイルを開く（プロジェクトのフォルダの中だけ）。
// Claude タブは Unity プロジェクトとして Rider で（.sln を指定）、Cursor タブは Sublime Text で開く
const RIDER_BIN = '/Applications/Rider.app/Contents/MacOS/rider';

function findSolution(root) {
  const slns = fs.readdirSync(root).filter((f) => f.endsWith('.sln'));
  return slns.find((f) => f === `${path.basename(root)}.sln`) || slns[0] || null;
}

ipcMain.handle('file:open', (_e, { projectPath, filePath, agent }) => {
  try {
    const root = fs.realpathSync(projectPath);
    const target = path.resolve(root, filePath);
    if (!fs.existsSync(target)) {
      return { ok: false, message: `ファイルがありません: ${target}` };
    }
    const real = fs.realpathSync(target);
    if (real !== root && !real.startsWith(root + path.sep)) {
      return { ok: false, message: 'プロジェクトのフォルダの外のファイルは開きません' };
    }
    const { execFile, spawn } = require('child_process');
    if (agent !== 'cursor') {
      const sln = findSolution(root);
      if (!sln) {
        return { ok: false, message: `.sln が見つかりません（Unity プロジェクトとして開けません）: ${root}` };
      }
      if (!fs.existsSync(RIDER_BIN)) {
        return { ok: false, message: `Rider が見つかりません: ${RIDER_BIN}` };
      }
      // Rider の起動コマンドは、起動中は待たされることがあるので、切り離して実行する
      return new Promise((resolve) => {
        const child = spawn(RIDER_BIN, [path.join(root, sln), real], { detached: true, stdio: 'ignore' });
        child.on('error', (err) => resolve({ ok: false, message: `Rider で開けませんでした: ${err.message}` }));
        child.unref();
        setTimeout(() => resolve({ ok: true }), 300);
      });
    }
    return new Promise((resolve) => {
      execFile('open', ['-a', 'Sublime Text', real], (err, _stdout, stderr) => {
        resolve(err ? { ok: false, message: `Sublime Text で開けませんでした: ${(stderr || err.message).trim()}` } : { ok: true });
      });
    });
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) };
  }
});

// 会話の名前は記録ファイルに保存される（履歴一覧・検索・Claude Code 側にも反映される）
ipcMain.handle('sessions:rename', async (_e, { dir, sessionId, title }) => {
  try {
    const { renameSession } = await import('@anthropic-ai/claude-agent-sdk');
    await renameSession(sessionId, title, { dir });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) };
  }
});

// 動作確認時のみ環境変数で小さくできる（省略された履歴の読み直しを試すため）
const HISTORY_MAX_ITEMS = Number(process.env.CLAUDE_TABS_SELFTEST_HISTORY_MAX) || 300;
const INJECTED_TAG_PATTERN = /<(ide_[a-z_]+|system-reminder|command-[a-z-]+|local-command-[a-z-]+)>[\s\S]*?<\/\1>/g;

// withImageMarker: 履歴表示用に、画像ブロックを「[画像]」として残す（検索では本文だけを見る）
function extractText(content, withImageMarker) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (b && b.type === 'text' && typeof b.text === 'string') {
          return b.text;
        }
        return withImageMarker && b && b.type === 'image' ? '[画像]' : '';
      })
      .filter((t) => t !== '')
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
      const text = extractText(content, true).replace(INJECTED_TAG_PATTERN, '').trim();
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
  if (payload.agent === 'cursor') {
    runCursor(e.sender, payload);
  } else {
    runChat(e.sender, payload);
  }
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
      [...document.querySelectorAll('.project-head button')].find((b) => b.textContent === '＋').click();
      document.querySelector('#input').value = ${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_TEXT || 'selftest.txt というファイルを作成し、内容を hello にしてください。')};
      if (${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_PERMMODE || '')}) {
        document.querySelector('#mode-chip').click();
        const want = ${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_PERMMODE || '')};
        const item = [...document.querySelectorAll('#mode-menu .model-item')].find((r) => r.innerText.includes(want));
        item.click();
        console.log('mode chip:', document.querySelector('#mode-chip').innerText);
      }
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
      [...document.querySelectorAll('.project-head button')].find((b) => b.textContent === '＋').click();
      console.log('1. new tab        :', chip().innerText, '| disabled =', chip().disabled);
      await pick(${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_MODELPICK || 'Sonnet')});
      console.log('2. picked         :', chip().innerText);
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
    // 長いコマンドの実行中に「■ 停止」が効くか（止まるまでの時間）を見る
    // タブが多いとき、開いたタブがタブバーの見える位置に来るか
    const tabscrollScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(500);
      const bar = document.querySelector('#tabbar');
      const plus = [...document.querySelectorAll('.project-head button')].find((b) => b.textContent === '＋');
      const visible = (node) => {
        const a = node.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        return a.left >= b.left - 1 && a.right <= b.right + 1;
      };
      for (let i = 0; i < 14; i++) {
        plus.click();
        await sleep(50);
      }
      console.log('tabs:', document.querySelectorAll('.tab').length, '| overflow:', bar.scrollWidth > bar.clientWidth, '| 最後に開いたタブが見える:', visible(document.querySelector('.tab.active')));
      document.querySelectorAll('.tab')[0].click();
      await sleep(100);
      console.log('先頭のタブに切り替え -> 見える:', visible(document.querySelector('.tab.active')), '| scrollLeft:', bar.scrollLeft);
      bar.scrollLeft = 300;
      const before = bar.scrollLeft;
      renderChrome();
      console.log('同じタブのまま再描画 -> scrollLeft:', before, '->', bar.scrollLeft);
    })()`;
    const stopScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(500);
      [...document.querySelectorAll('.project-head button')].find((b) => b.textContent === '＋').click();
      document.querySelector('#input').value = 'Bashで次のコマンドをそのまま実行して（バックグラウンドにせず完了を待つ）: for i in $(seq 1 91); do sleep 1; done; echo finished91';
      document.querySelector('#composer').requestSubmit();
      for (let i = 0; i < 60 && !document.querySelector('.msg.tool'); i++) {
        await sleep(500);
      }
      await sleep(4000);
      console.log('stop pressed; running=', !!document.querySelector('.tab .status.running'));
      const t0 = Date.now();
      document.querySelector('#stop').click();
      for (let i = 0; i < 120 && document.querySelector('.tab .status.running, .tab .status.waiting'); i++) {
        await sleep(250);
      }
      console.log('stopped after ms:', Date.now() - t0, '| still running:', !!document.querySelector('.tab .status.running'));
      console.log(document.querySelector('.chat.active').innerText.slice(-200));
      await sleep(1500);
    })()`;
    const queueScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(500);
      [...document.querySelectorAll('.project-head button')].find((b) => b.textContent === '＋').click();
      const input = document.querySelector('#input');
      input.value = '「一つ目」とだけ返して';
      document.querySelector('#composer').requestSubmit();
      await sleep(300);
      console.log('submit label while running:', document.querySelector('#submit').innerText, '| disabled:', document.querySelector('#submit').disabled);
      input.value = '「二つ目」とだけ返して';
      document.querySelector('#composer').requestSubmit();
      console.log('queue rows:', document.querySelectorAll('.queue-item').length, '|', (document.querySelector('.queue-item') || {}).innerText);
      for (let i = 0; i < 120; i++) {
        await sleep(1000);
        if (!document.querySelector('.tab .status.running, .tab .status.waiting') && document.querySelectorAll('.msg.user').length >= 2 && !document.querySelector('.queue-item')) {
          break;
        }
      }
      await sleep(1500);
      console.log('queue rows after:', document.querySelectorAll('.queue-item').length);
      console.log('--- chat text ---');
      console.log(document.querySelector('.chat.active').innerText);
    })()`;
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
    // Cursor のエージェント: Cursor 区画のタブを開き、文面を送って表示を確認する（CLAUDE_TABS_SELFTEST_SEND、| 区切りで複数可）
    const cursorScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(800);
      console.log('sections:', [...document.querySelectorAll('.section-head')].map((n) => n.textContent));
      const buttons = document.querySelectorAll('.project-head button');
      buttons[buttons.length - 1].click();
      await sleep(300);
      console.log('chip:', document.querySelector('#model-chip').innerText, '| disabled:', document.querySelector('#model-chip').disabled);
      console.log('banner:', (document.querySelector('.chat.active .agent-banner') || {}).innerText);
      console.log('tab tag:', (document.querySelector('.tab .agent-tag') || {}).innerText);
      for (const text of ${JSON.stringify((process.env.CLAUDE_TABS_SELFTEST_SEND || '「はい」とだけ返して').split('|'))}) {
        document.querySelector('#input').value = text;
        document.querySelector('#composer').requestSubmit();
        await sleep(500);
        if (${JSON.stringify(!!process.env.CLAUDE_TABS_SELFTEST_ABORT)}) {
          await sleep(2500);
          document.querySelector('#stop').click();
        }
        for (let i = 0; i < 90; i++) {
          await sleep(1000);
          if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
            break;
          }
        }
      }
      console.log('--- chat text ---');
      console.log(document.querySelector('.chat.active').innerText.slice(0, 1500));
      console.log('chip after:', document.querySelector('#model-chip').innerText);
    })()`;
    // 画像の添付: 貼り付けを再現して添付 → 質問を送り、答えを確認する（CLAUDE_TABS_SELFTEST_IMAGE に画像のパス、_AGENT=cursor で Cursor 側）
    const imageScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(800);
      const buttons = document.querySelectorAll('.project-head button');
      (${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_AGENT === 'cursor')} ? buttons[buttons.length - 1] : buttons[0]).click();
      await sleep(300);
      const bin = atob(${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_IMAGE ? fs.readFileSync(process.env.CLAUDE_TABS_SELFTEST_IMAGE).toString('base64') : '')});
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'red.png', { type: 'image/png' }));
      const input = document.querySelector('#input');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await sleep(500);
      console.log('thumbnails:', document.querySelectorAll('#attachments .attach img').length, '| bar hidden:', document.querySelector('#attachments').hidden);
      // 文字ファイルは添付されない
      const dt2 = new DataTransfer();
      dt2.items.add(new File(['x'], 'a.txt', { type: 'text/plain' }));
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt2, bubbles: true, cancelable: true }));
      const dropEvt = new DragEvent('drop', { dataTransfer: dt2, bubbles: true, cancelable: true });
      document.querySelector('#composer').dispatchEvent(dropEvt);
      await sleep(500);
      console.log('after txt drop: note =', (document.querySelector('.attach-note') || {}).innerText, '| thumbnails:', document.querySelectorAll('#attachments .attach img').length);
      input.value = 'この画像の全体の色を一言で答えて';
      document.querySelector('#composer').requestSubmit();
      await sleep(500);
      console.log('after send: thumbnails in bar:', document.querySelectorAll('#attachments .attach img').length, '| sent images in chat:', document.querySelectorAll('.chat.active .msg.user .sent-images img').length);
      for (let i = 0; i < 90; i++) {
        await sleep(1000);
        if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
          break;
        }
      }
      console.log('--- chat text ---');
      console.log(document.querySelector('.chat.active').innerText.slice(0, 600));
    })()`;
    // 使用量の表示: 起動時の取得と、クリックでの更新を確認する
    const usageScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const u = document.querySelector('#usage');
      for (let i = 0; i < 40 && u.hidden; i++) {
        await sleep(500);
      }
      console.log('hidden:', u.hidden, '| class:', JSON.stringify(u.className), '| text:', u.innerText.replace(/\\n/g, ' '));
      console.log('title:', u.title.replace(/\\n/g, ' / '));
      console.log('bar width:', (u.querySelector('.bar > span') || {}).style && u.querySelector('.bar > span').style.width);
      u.click();
      await sleep(3000);
      console.log('after click:', u.innerText.replace(/\\n/g, ' '));
    })()`;
    // Unity の前面化: CLAUDE_TABS_SELFTEST_UNITY にカンマ区切りのパスを指定し、結果を表示する
    const unityScript = `(async () => {
      for (const p of ${JSON.stringify((process.env.CLAUDE_TABS_SELFTEST_UNITY || '').split(','))}) {
        const r = await window.api.focusUnity(p);
        console.log(p, '=>', JSON.stringify(r));
      }
      console.log('buttons:', [...document.querySelectorAll('.project-head .unity-btn')].length);
    })()`;
    // ブランチ表示: 1 秒後と 13 秒後のブランチ表示を出す（その間にブランチを切り替えて、反映を確認する）
    const branchScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const show = (label) => console.log(label, JSON.stringify([...document.querySelectorAll('.project')].map((p) => p.querySelector('.name').textContent + ' -> ' + ((p.querySelector('.branch') || {}).textContent || '(none)'))));
      await sleep(1000);
      show('t=1s');
      await sleep(12000);
      show('t=13s');
    })()`;
    // Cursor の履歴: Cursor 区画の最初のプロジェクトの履歴を開き、一覧と最初の会話の表示を確認する
    const cursorHistoryScript = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(1000);
      const findCursorBox = () => {
        const heads = [...document.querySelectorAll('.section-head')];
        return [...document.querySelectorAll('.project')].find((p) => p.compareDocumentPosition(heads[1]) & Node.DOCUMENT_POSITION_PRECEDING);
      };
      findCursorBox().querySelector('.history-toggle').click();
      await sleep(2500);
      const cursorBox = findCursorBox();
      const rows = [...cursorBox.querySelectorAll('.history-row')];
      console.log('cursor history rows:', rows.length);
      console.log('claude-section toggles:', JSON.stringify([...document.querySelectorAll('.project')].filter((p) => !findCursorBox() || p !== findCursorBox()).map((p) => (p.querySelector('.history-toggle') || {}).innerText)), '| claude rows:', document.querySelectorAll('.project:first-of-type .history-row').length);
      for (const r of rows) {
        console.log('  row:', r.innerText.replace(/\\n/g, ' | '));
      }
      if (rows.length > 0) {
        rows[Number(${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_ROW || '0')})].click();
        await sleep(2500);
      }
      console.log('tab tag:', (document.querySelector('.tab .agent-tag') || {}).innerText, '| chip:', document.querySelector('#model-chip').innerText);
      if (${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_OPENFILE || '')}) {
        const cwd = tabs.get(activeId).project.path;
        // 履歴の会話を順に開き、編集行のリンクを探す
        console.log('file-links in chat:', document.querySelectorAll('.chat.active .file-link').length, '| first:', (document.querySelector('.chat.active .file-link') || {}).innerText);
        console.log('outside:', JSON.stringify(await window.api.openFile(cwd, '/etc/hosts')));
        console.log('traversal:', JSON.stringify(await window.api.openFile(cwd, '../../../etc/hosts')));
        console.log('missing:', JSON.stringify(await window.api.openFile(cwd, 'nothing-here.txt')));
        console.log('claude-no-sln:', JSON.stringify(await window.api.openFile(cwd, 'agenttest.txt', 'claude')));
        console.log('claude-outside:', JSON.stringify(await window.api.openFile(cwd, '/etc/hosts', 'claude')));
        const link = document.querySelector('.chat.active .file-link');
        if (link) {
          link.click();
          await sleep(2000);
          console.log('error nodes after click:', document.querySelectorAll('.chat.active .msg.error').length, '|', [...document.querySelectorAll('.chat.active .msg.error')].map((n) => n.innerText).join(' / '));
        }
      }
      if (${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_RENAME || '')}) {
        applyRename(tabs.get(activeId), ${JSON.stringify(process.env.CLAUDE_TABS_SELFTEST_RENAME || '')});
        await sleep(2000);
        console.log('rows after rename:', JSON.stringify([...findCursorBox().querySelectorAll('.history-row')].map((r) => r.innerText.split('\\n')[0])));
        console.log('list titles:', JSON.stringify((await window.api.listCursorSessions(tabs.get(activeId).project.path)).map((x) => x.title)));
        console.log('tab title:', (document.querySelector('.tab.active .name') || document.querySelector('.tab .name') || {}).innerText);
      }
    })()`;
    const script = { tabscroll: tabscrollScript, stop: stopScript, queue: queueScript, cursorhistory: cursorHistoryScript, branch: branchScript, unity: unityScript, usage: usageScript, image: imageScript, cursor: cursorScript, cmd: cmdScript, slash: slashScript, history: historyScript, restore: restoreScript, write: writeScript, notify: notifyScript, model: modelScript, search: searchScript, jump: jumpScript }[mode];
    try {
      if (mode === 'rename') {
        // 本物のマウス操作（ダブルクリック）で名前を変える。タブで 1 回、サイドバーで 1 回
        const ex = (code) => win.webContents.executeJavaScript(code);
        const dblclick = async (x, y) => {
          for (const clickCount of [1, 2]) {
            win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount });
            win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount });
            await new Promise((r) => setTimeout(r, 60));
          }
          await new Promise((r) => setTimeout(r, 300));
        };
        const centerOf = (sel) => ex(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
        await ex(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          await sleep(800);
          document.querySelector('.project-head button:last-child').click();
          document.querySelector('#input').value = '「はい」とだけ返して';
          document.querySelector('#composer').requestSubmit();
          for (let i = 0; i < 90; i++) {
            await sleep(1000);
            if (!document.querySelector('.tab .status.running, .tab .status.waiting')) {
              break;
            }
          }
          console.log('before:', document.querySelector('.tab .title').innerText);
        })()`);
        // 1) タブで名前を変える（開いている会話は、最初はこのタブがアクティブ）
        const p1 = await centerOf('.tab .tab-name');
        await dblclick(p1.x, p1.y);
        console.log('[tab] input shown:', await ex(`!!document.querySelector('.tab .rename-input')`));
        await ex(`(async () => {
          const i = document.querySelector('.rename-input');
          i.value = '名前変更テスト ' + Date.now().toString().slice(-4);
          i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 1500));
        })()`);
        console.log('[tab] after Enter:', await ex(`document.querySelector('.tab .title').innerText + ' | sidebar: ' + document.querySelector('.conv .title').innerText`));
        // 2) サイドバーで、Esc でキャンセル
        const p2 = await centerOf('.conv .title');
        await dblclick(p2.x, p2.y);
        console.log('[sidebar] input shown:', await ex(`!!document.querySelector('.conv .rename-input')`));
        await ex(`(() => {
          const i = document.querySelector('.rename-input');
          i.value = '破棄されるはず';
          i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        })()`);
        console.log('[sidebar] after Esc:', await ex(`document.querySelector('.conv .title').innerText`));
        // 3) 履歴（記録ファイル）に新しい名前が出るか
        await ex(`document.querySelector('.history-toggle').click()`);
        await new Promise((r) => setTimeout(r, 2500));
        console.log('[history] rows (open tab hidden from list):', await ex(`[...document.querySelectorAll('.history-row .title')].map((n) => n.innerText).slice(0, 3)`));
        const { listSessions } = await import('@anthropic-ai/claude-agent-sdk');
        const list = await listSessions({ dir: process.env.CLAUDE_TABS_SELFTEST_CWD, limit: 3, includeWorktrees: false });
        console.log('[sdk listSessions] top:', list.slice(0, 3).map((s) => `${s.customTitle || '(no custom)'} @${new Date(s.lastModified).toLocaleTimeString()}`));
      } else {
        await win.webContents.executeJavaScript(script);
      }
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
