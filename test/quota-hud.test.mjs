import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const HUD_REL = 'vendor/quota-hud/quota-hud.js';

// ── 极简 DOM：仅覆盖 quota-hud.js 用到的 API ──
function createFakeDom() {
  const byId = new Map();
  class Node {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this._text = '';
      this.className = '';
      const props = new Map();
      this.style = { setProperty: (k, v) => props.set(k, String(v)), getPropertyValue: (k) => props.get(k) || '', removeProperty: (k) => props.delete(k) };
      this.title = '';
      this.type = '';
    }
    get id() { return this.attributes.get('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get isConnected() { let n = this; while (n) { if (n === doc.documentElement) return true; n = n.parentNode; } return false; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === 'id') byId.set(String(v), this); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
    append(...cs) { cs.forEach((c) => this.appendChild(c)); }
    replaceChildren(...cs) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ''; this.append(...cs); }
    remove() { if (this.parentNode) { const p = this.parentNode; p.children = p.children.filter((c) => c !== this); this.parentNode = null; } }
    addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, new Set()); this.listeners.get(t).add(fn); }
    removeEventListener(t, fn) { this.listeners.get(t)?.delete(fn); }
    dispatch(t, ev = {}) { for (const fn of [...(this.listeners.get(t) || [])]) fn({ target: this, stopPropagation() {}, preventDefault() {}, button: 0, clientY: 0, ...ev }); }
    closest() { return null; }
    getBoundingClientRect() { return { top: 100, left: 0, width: 212, height: 120 }; }
    get offsetHeight() { return 120; }
    querySelectorAll(sel) {
      const parts = String(sel || '').split(',').map((s) => s.trim()).filter(Boolean);
      const matchOne = (n, p) => {
        if (p.startsWith('.')) return String(n.className).split(/\s+/).includes(p.slice(1));
        const attrPairs = [...p.matchAll(/\[([^\]=]+)="([^"]*)"\]/g)];
        if (attrPairs.length) return attrPairs.every(([, k, v]) => n.getAttribute(k) === v);
        return n.tagName === p.toUpperCase() || String(n.className).split(/\s+/).includes(p);
      };
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (parts.some((p) => matchOne(c, p))) out.push(c); walk(c); } };
      walk(this);
      return out;
    }
  }
  const doc = {
    hidden: false,
    listeners: new Map(),
    createElement: (t) => new Node(t),
    createElementNS: (_ns, t) => new Node(t),
    querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
    querySelector: (sel) => doc.documentElement.querySelectorAll(sel)[0] || null,
    getElementById: (id) => { const n = byId.get(id); return n && n.isConnected ? n : null; },
    addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, new Set()); this.listeners.get(t).add(fn); },
    removeEventListener(t, fn) { this.listeners.get(t)?.delete(fn); },
  };
  doc.documentElement = new Node('html');
  doc.head = doc.documentElement.appendChild(new Node('head'));
  doc.body = doc.documentElement.appendChild(new Node('body'));
  return doc;
}

function createContext({ snapshot = null, storage = new Map() } = {}) {
  const document = createFakeDom();
  const timers = new Set();
  const calls = [];
  const win = {
    document,
    innerHeight: 900,
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t; },
    clearTimeout: (t) => timers.delete(t),
    setInterval: (fn, ms) => { const t = { fn, ms, every: true }; timers.add(t); return t; },
    clearInterval: (t) => timers.delete(t),
    addEventListener() {},
    removeEventListener() {},
    navigator: { language: 'zh-CN' },
    console,
    JSON, Math, Date, Promise, Map, Set, Number, String, Array, Object, Boolean, Error, Symbol, Buffer,
    agPulseHost: {
      getMetrics: async (req) => { calls.push(req); return snapshot; },
    },
  };
  win.window = win;
  win.globalThis = win;
  const ctx = vm.createContext(win);
  return { ctx, win, document, timers, calls, storage };
}

const flush = async (ctx) => {
  // 运行 setTimeout(0~1200ms) 的一次性定时器，并让 Promise 链跑完
  for (let i = 0; i < 6; i += 1) {
    for (const t of [...ctx.timers]) if (!t.every && t.ms <= 11000) { ctx.timers.delete(t); t.fn(); }
    await new Promise((r) => setImmediate(r));
  }
};

const SNAPSHOT = {
  groups: [
    { id: 'claude-pool', name: 'Claude', windows: { '5h': { remainingFraction: 0.12, resetAt: Date.now() + 2 * 3600e3 }, weekly: { remainingFraction: 0.66, resetAt: Date.now() + 3 * 86400e3 } } },
    { id: 'gemini-pool', name: 'Gemini', windows: { '5h': { remainingFraction: 0.82, resetAt: Date.now() + 3600e3 }, weekly: { remainingFraction: 0.4, resetAt: Date.now() + 5 * 86400e3 } } },
  ],
};

function loadRuntime(env) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'usage-core.js'), 'utf8'), env.ctx);
}

test('quota-hud: renders four XP bars (2 pools × 5h/weekly) ordered Gemini→Claude with warn state, collapse persistence and clean destroy', async () => {
  const env = createContext({ snapshot: SNAPSHOT });
  env.document.documentElement.lang = 'en'; // Antigravity 宿主 <html lang> 恒为 en，不得据此判定界面语言
  env.win.__agPrism = { getState: () => ({ cfg: { language: 'auto' } }) };
  loadRuntime(env);
  vm.runInContext(fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8'), env.ctx);
  const hud = env.win.__agPrismQuotaHud;
  assert.ok(hud && typeof hud.destroy === 'function', 'HUD api must be exposed');
  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  assert.ok(rootEl, 'HUD root must mount into body');
  assert.equal(rootEl.querySelectorAll('.agq-title')[0].textContent, '配额余量', 'language=auto must follow navigator (zh-CN), not host <html lang>');
  assert.equal(rootEl.getAttribute('translate'), 'no');
  assert.ok(env.document.getElementById('ag-prism-quota-hud-css'), 'HUD stylesheet must be injected');

  await flush(env);
  assert.equal(env.calls.length >= 1, true, 'must request metrics');
  assert.equal(env.calls[0].quotaRefresh, true, 'first fetch should refresh quota once');

  const rowsEls = rootEl.querySelectorAll('.agq-row');
  assert.equal(rowsEls.length, 4, 'expected 4 bars');
  const kinds = rowsEls.map((r) => r.getAttribute('data-kind'));
  assert.deepEqual(kinds, ['gemini', 'gemini', 'claude', 'claude']);
  const pcts = rootEl.querySelectorAll('.agq-pct').map((n) => n.textContent);
  assert.deepEqual(pcts, ['82%', '40%', '12%', '66%']);
  assert.equal(rowsEls[2].getAttribute('data-warn'), '2', '12% must be critical');
  assert.equal(rowsEls[1].getAttribute('data-warn'), '0');
  const lvs = rootEl.querySelectorAll('.agq-lv').map((n) => n.textContent);
  assert.deepEqual(lvs, ['5H', '周', '5H', '周']);
  const fill = rootEl.querySelectorAll('.agq-fill')[0];
  assert.equal(fill.style.getPropertyValue('--p'), '0.8200');
  assert.equal(rowsEls[0].getAttribute('role'), 'meter');
  assert.equal(rowsEls[0].getAttribute('aria-valuenow'), '82');

  // 分组昵称与竖管刻度说明（中文界面：哈吉米 / 克劳德）
  const glabels = rootEl.querySelectorAll('.agq-glabel').map((n) => n.textContent);
  assert.deepEqual(glabels, ['哈吉米', '克劳德']);
  const groupsEls = rootEl.querySelectorAll('.agq-group');
  assert.equal(groupsEls.length, 2);
  assert.equal(groupsEls[0].querySelectorAll('.agq-row').length, 2, 'each pool group holds 5h + weekly tubes');
  assert.deepEqual(rootEl.querySelectorAll('.agq-cap').map((n) => n.textContent), ['5H', '周', '5H', '周']);
  const fill0 = rootEl.querySelectorAll('.agq-fill')[0];
  assert.equal(fill0.querySelectorAll('agq-wave').length, 2, 'two flowing wave layers');
  assert.equal(fill0.querySelectorAll('agq-bub').length, 3, 'three rising bubbles');
  assert.equal(fill0.querySelectorAll('agq-tip').length, 1, 'leading-edge meniscus tip');

  // 折叠并持久化
  const foldBtn = rootEl.querySelectorAll('.agq-fold')[0];
  foldBtn.dispatch('click');
  assert.equal(rootEl.hasAttribute('data-collapsed'), true);
  assert.equal(JSON.parse(env.storage.get('ag-prism:quotaHud.v1')).collapsed, true);

  // 数值下降 → 填充立即更新
  SNAPSHOT.groups[1].windows['5h'].remainingFraction = 0.5;
  await hud.refresh();
  assert.equal(rootEl.querySelectorAll('.agq-pct')[0].textContent, '50%');

  hud.destroy();
  assert.equal(env.document.getElementById('ag-prism-quota-hud'), null);
  assert.equal(env.document.getElementById('ag-prism-quota-hud-css'), null);
  assert.equal([...env.timers].filter((t) => t.every).length, 0, 'interval must be cleared');
  assert.equal(env.win.__agPrismQuotaHud, undefined);
});

test('quota-hud: restores collapsed prefs, shows empty state without data, and re-evaluation hot-replaces the old instance', async () => {
  const storage = new Map([['ag-prism:quotaHud.v1', JSON.stringify({ top: 55, collapsed: true })]]);
  const env = createContext({ snapshot: { groups: [] }, storage });
  env.win.navigator = { language: 'en-US' };
  loadRuntime(env);
  const src = fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8');
  vm.runInContext(src, env.ctx);
  const first = env.win.__agPrismQuotaHud;
  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  assert.equal(rootEl.querySelectorAll('.agq-title')[0].textContent, 'QUOTA', 'English system language keeps English labels');
  assert.equal(rootEl.hasAttribute('data-collapsed'), true);
  assert.equal(rootEl.style.getPropertyValue('--qh-top'), '55%');
  await flush(env);
  assert.equal(rootEl.querySelectorAll('.agq-row').length, 0);
  assert.equal(rootEl.querySelectorAll('.agq-empty').length, 1);

  vm.runInContext(src, env.ctx);
  const second = env.win.__agPrismQuotaHud;
  assert.notEqual(first, second);
  assert.equal(first.getDebugState().destroyed, true, 'old instance must be destroyed on hot replace');
  assert.equal(env.document.body.children.filter((c) => c.id === 'ag-prism-quota-hud').length, 1, 'exactly one HUD root');
  second.destroy();
});

test('quota-hud: Channel 12 compiles the HUD into the minified expression, mounts it end-to-end, and every remove path tears it down', async () => {
  const cdp = require(path.join(ROOT, 'cdp.js'));
  const expr = cdp.buildHomeStudioChannelExpression({ homeLayout: 'studio' }, { noDiskCache: true });
  assert.ok(expr.includes('__agPrismQuotaHud'), 'Channel 12 must embed quota HUD');
  assert.doesNotThrow(() => new Function(expr));

  const env = createContext({ snapshot: SNAPSHOT });
  env.win.self = env.win; env.win.top = env.win;
  env.win.location = { href: 'vscode-file://vscode-app/index.html' };
  loadRuntime(env);
  vm.runInContext(expr, env.ctx);
  await flush(env);
  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  assert.ok(rootEl, 'minified channel must mount HUD');
  assert.equal(rootEl.querySelectorAll('.agq-row').length, 4);

  const removeExpr = cdp.REMOVE_EXPRESSION;
  assert.ok(removeExpr.includes('__agPrismQuotaHud') && removeExpr.includes('ag-prism-quota-hud'), 'REMOVE_EXPRESSION must destroy HUD');
  const homeRemove = cdp.HOME_STUDIO_REMOVE_EXPRESSION;
  if (typeof homeRemove === 'string') assert.ok(homeRemove.includes('__agPrismQuotaHud'), 'HOME_STUDIO_REMOVE_EXPRESSION must destroy HUD');
  env.win.__agPrismQuotaHud.destroy();

  assert.equal(cdp.RUNTIME_PARTS.some((p) => p.includes('quota-hud')), false, 'HUD must add 0 B to Channel 1');
  const raw = fs.readFileSync(path.join(ROOT, HUD_REL));
  assert.equal(raw[0] === 0xef && raw[1] === 0xbb, false, 'no BOM');
  assert.equal(raw.includes(Buffer.from('\r\n')), false, 'LF only');
  assert.equal(raw.toString('utf8').includes('innerHTML'), false, 'no innerHTML');
  const src = raw.toString('utf8');
  assert.equal(/animation:[^;]*agq-shine/.test(src) || src.includes('background-position:120%'), false, 'shine must not animate background-position (repaint jank)');
  assert.ok(src.includes('@keyframes agq-sweep{0%{transform:translate3d('), 'shine must animate transform only');
  assert.ok(src.includes('[data-collapsed] .agq-bar::after{content:') && src.includes('@keyframes agq-sweep-v{0%{transform:translate3d('), 'collapsed glass tubes must keep a transform-only shine sweep');
  assert.ok(!/@keyframes agq-pulse\{[^}]*filter/.test(src), 'warn pulse must not animate filter');
});

test('quota-hud: survives document-start when head/body/documentElement are null and mounts on DOMContentLoaded', async () => {
  const cdp = require(path.join(ROOT, 'cdp.js'));
  const expr = cdp.buildHomeStudioChannelExpression({ homeLayout: 'studio' }, { noDiskCache: true });
  const env = createContext({ snapshot: SNAPSHOT });
  env.win.self = env.win; env.win.top = env.win;
  env.win.location = { href: 'vscode-file://vscode-app/index.html' };
  const realHtml = env.document.documentElement;
  const realHead = env.document.head;
  const realBody = env.document.body;
  // 模拟 Page.addScriptToEvaluateOnNewDocument 在 document-start 执行时的空 DOM 状态
  env.document.documentElement = null;
  env.document.head = null;
  env.document.body = null;
  loadRuntime(env);
  vm.runInContext(expr, env.ctx);
  assert.ok(env.win.__agPrismQuotaHud, 'HUD controller must initialize even at document-start');

  // 恢复 DOM 并触发 DOMContentLoaded
  env.document.documentElement = realHtml;
  env.document.head = realHead;
  env.document.body = realBody;
  for (const fn of [...(env.document.listeners.get('DOMContentLoaded') || [])]) fn();
  await flush(env);

  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  assert.ok(rootEl && rootEl.isConnected, 'HUD must mount onto body after DOMContentLoaded');
  assert.ok(env.document.getElementById('ag-prism-quota-hud-css')?.isConnected, 'HUD CSS must mount onto head after DOMContentLoaded');
  assert.equal(rootEl.querySelectorAll('.agq-row').length, 4);
  env.win.__agPrismQuotaHud.destroy();
});

test('quota-hud: deduplicates identical 5h Gemini/Argon/Neon fallback pools when weekly is absent', async () => {
  const resetIso = new Date(Date.now() + 4 * 3600e3).toISOString();
  const { fallbackQuotaFromUserStatus } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const fbGroups = fallbackQuotaFromUserStatus({
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini 4 Carbon', modelOrAlias: { model: 'gemini-4-carbon' }, quotaInfo: { remainingFraction: 0.98, resetTime: resetIso } },
          { label: 'Gemini 4 Argon', modelOrAlias: { model: 'gemini-4-argon' }, quotaInfo: { remainingFraction: 0.98, resetTime: resetIso } },
          { label: 'Orchestrator (Neon)', modelOrAlias: { model: 'orchestrator-neon' }, quotaInfo: { remainingFraction: 0.98, resetTime: resetIso } },
          { label: 'Claude Opus 4.6', modelOrAlias: { model: 'claude-opus-4-6' }, quotaInfo: { remainingFraction: 1, resetTime: resetIso } },
        ],
      },
    },
  });
  assert.equal(fbGroups.some((g) => /orchestrator/i.test(g.id)), false, 'Orchestrator (Neon) must merge into gemini fallback pool');

  const env = createContext({ snapshot: { groups: fbGroups } });
  loadRuntime(env);
  vm.runInContext(fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8'), env.ctx);
  await flush(env);

  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  const names = rootEl.querySelectorAll('.agq-name').map((n) => n.textContent);
  assert.deepEqual(names, ['Gemini', 'Claude / GPT']);
  assert.deepEqual(rootEl.querySelectorAll('.agq-pct').map((n) => n.textContent), ['98%', '100%']);
  env.win.__agPrismQuotaHud.destroy();
});

test('quota-hud: renderer-rpc-adapter reads modelQuotaApi.queries when activeLs.retrieveUserQuotaSummary is removed and classifies Gemini Models cleanly', async () => {
  const { buildRendererRpcExpression, normalizeRendererQuotaSummary } = await import('../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs');
  const { quotaMetrics } = await import('../vendor/pulse-dashboard/sidecars/panel/metrics.mjs');
  const expr = buildRendererRpcExpression('RetrieveUserQuotaSummary', {});
  const fakeWin = {
    __agPrismLsRef: { getUserStatus: async () => ({}), getCascadeTrajectory: async () => ({}) },
    __agPrismStoreRef: {
      getState: () => ({
        modelQuotaApi: {
          queries: {
            all: {
              status: 'fulfilled',
              data: {
                groups: [
                  {
                    displayName: 'Gemini Models',
                    description: 'Models within this group: Gemini 4 Neon, Orchestrator (Argon)',
                    buckets: [
                      { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.32 }, disabled: false, resetTime: { seconds: String(Math.floor(Date.now() / 1000) + 3 * 86400), nanos: 0 } },
                      { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.97 }, disabled: false, resetTime: { seconds: String(Math.floor(Date.now() / 1000) + 3600), nanos: 0 } },
                    ],
                  },
                  {
                    displayName: 'Claude and GPT models',
                    buckets: [
                      { bucketId: '3p-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0 }, disabled: false, resetTime: { seconds: String(Math.floor(Date.now() / 1000) + 86400), nanos: 0 } },
                      { bucketId: '3p-5h', window: '5h', remaining: { case: 'remainingFraction', value: 1 }, disabled: true },
                    ],
                  },
                ],
              },
            },
          },
        },
      }),
    },
  };
  fakeWin.window = fakeWin;
  fakeWin.globalThis = fakeWin;
  const res = await vm.runInNewContext(expr, fakeWin);
  assert.equal(res.ok, true);
  const normalized = normalizeRendererQuotaSummary(res.data);
  const groups = quotaMetrics(normalized.response);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].windows.weekly.remaining, 0.32);
  assert.equal(groups[0].windows['5h'].remaining, 0.97);
  assert.equal(groups[1].windows.weekly.remaining, 0);

  const env = createContext({ snapshot: { groups } });
  loadRuntime(env);
  vm.runInContext(fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8'), env.ctx);
  await flush(env);
  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  assert.deepEqual(rootEl.querySelectorAll('.agq-name').map((n) => n.textContent), ['Gemini', 'Gemini', 'Claude / GPT']);
  assert.deepEqual(rootEl.querySelectorAll('.agq-lv').map((n) => n.textContent), ['5H', '周', '周']);
  assert.deepEqual(rootEl.querySelectorAll('.agq-pct').map((n) => n.textContent), ['97%', '32%', '0%']);
  assert.equal(rootEl.querySelectorAll('.agq-flow-h').length, 3, 'expanded horizontal fluid flow layer on every bar');
  env.win.__agPrismQuotaHud.destroy();
});

test('store: persists 7d weekly quota to disk cache and merges it with live 5h fallback after reload', async () => {
  const os = await import('node:os');
  const { MetricsStore } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-qcache-'));
  const future5h = new Date(Date.now() + 3 * 3600e3).toISOString();
  const future7d = new Date(Date.now() + 4 * 86400e3).toISOString();
  let mode = 'full';
  const mockClient = {
    async call(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            email: 'u@example.com',
            cascadeModelConfigData: {
              clientModelConfigs: [
                { label: 'Gemini 4 Hydrogen', modelOrAlias: { model: 'gemini-4-hydrogen' }, quotaInfo: { remainingFraction: 0.91, resetTime: future5h } },
                { label: 'Claude Opus 5.5', modelOrAlias: { model: 'claude-opus-5-5' }, quotaInfo: { remainingFraction: 1, resetTime: future5h } },
              ],
            },
          },
        };
      }
      if (method === 'RetrieveUserQuotaSummary') {
        if (mode === 'full') {
          return {
            groups: [
              { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.97, resetTime: future5h }, { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.32, resetTime: future7d }] },
              { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0, resetTime: future7d }] },
            ],
          };
        }
        return { groups: [] };
      }
      return {};
    },
  };
  try {
    const s1 = new MetricsStore(mockClient, { dataDir: tmpDir, transcripts: null });
    await s1.refreshQuota(true);
    assert.equal(s1.quota[0].windows.weekly.remaining, 0.32);

    // 模拟 Ctrl+Shift+R 后新 MetricsStore 实例且 modelQuotaApi.queries 暂为空
    mode = 'empty';
    const s2 = new MetricsStore(mockClient, { dataDir: tmpDir, transcripts: null });
    await s2.refreshQuota(true);
    const gem = s2.quota.find((g) => g.id === 'gemini');
    const claude = s2.quota.find((g) => g.id === 'claude');
    assert.equal(gem.windows['5h'].remaining, 0.91, '5h must stay live from GetUserStatus');
    assert.equal(gem.windows.weekly.remaining, 0.32, 'weekly 7d must be preserved from disk cache');
    assert.equal(claude.windows.weekly.remaining, 0, '0% weekly must be preserved from disk cache');

    // 当 Gemini/Claude 已合并 7d 缓存而 fallback 仍带出同池 Gemini Argon 5H 时，HUD 必须去重 Argon
    const s3Groups = [
      ...s2.quota,
      { id: 'gemini-argon', name: 'Gemini (Argon)', windows: { '5h': { available: true, remaining: 0.91, resetAt: future5h } } },
    ];
    const env = createContext({ snapshot: { groups: s3Groups } });
    loadRuntime(env);
    vm.runInContext(fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8'), env.ctx);
    await flush(env);
    const rootEl = env.document.getElementById('ag-prism-quota-hud');
    assert.deepEqual(rootEl.querySelectorAll('.agq-name').map((n) => n.textContent), ['Gemini', 'Gemini', 'Claude / GPT', 'Claude / GPT']);
    env.win.__agPrismQuotaHud.destroy();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('quota-hud: refreshes immediately when Redux modelQuotaApi.queries updates via store.subscribe', async () => {
  const subs = new Set();
  let mqTs = 1000;
  let calls = 0;
  const env = createContext({ snapshot: SNAPSHOT });
  env.win.agPulseHost.getMetrics = async (req) => {
    calls += 1;
    return {
      groups: [
        { id: 'gemini', name: 'Gemini', windows: { '5h': { available: true, remaining: calls >= 2 ? 0.85 : 0.97, resetAt: new Date(Date.now() + 3600e3).toISOString() }, weekly: { available: true, remaining: calls >= 2 ? 0.28 : 0.32, resetAt: new Date(Date.now() + 3 * 86400e3).toISOString() } } },
      ],
    };
  };
  env.win.__agPrismStoreRef = {
    getState: () => ({ modelQuotaApi: { queries: { all: { fulfilledTimeStamp: mqTs } } } }),
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
  };
  loadRuntime(env);
  vm.runInContext(fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8'), env.ctx);
  await flush(env);
  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  assert.deepEqual(rootEl.querySelectorAll('.agq-pct').map((n) => n.textContent), ['97%', '32%']);

  // 模拟点开 View Usage 后 modelQuotaApi.queries.all 刷新
  mqTs = 2000;
  for (const fn of subs) fn();
  await flush(env);
  assert.deepEqual(rootEl.querySelectorAll('.agq-pct').map((n) => n.textContent), ['85%', '28%']);

  env.win.__agPrismQuotaHud.destroy();
  assert.equal(subs.size, 0, 'store subscription must unsubscribe on destroy');
});

test('quota-hud: localOnly sidebar filter hides remote-computer rows while keeping This computer & selected rows, and restores cleanly', async () => {
  const env = createContext({ snapshot: SNAPSHOT });
  const mkRow = (titleTxt, hostTxt, selected = false) => {
    const r = env.document.createElement('div');
    r.setAttribute('data-testid', 'conversation-row-sidebar');
    if (selected) r.setAttribute('data-selected', 'true');
    const t = env.document.createElement('div'); t.textContent = titleTxt;
    const h = env.document.createElement('span'); h.textContent = hostTxt;
    r.append(t, h);
    env.document.body.appendChild(r);
    return r;
  };
  const rLocal = mkRow('Antigravity界面调整', 'This computer');
  const rRemote = mkRow('Computer Networks Exam', 'ziqhuawei-matebook-6-local-vivid...');
  const rRemoteSel = mkRow('Active Remote Task', 'ziqhuawei-matebook-6-local-vivid...', true);

  loadRuntime(env);
  vm.runInContext(fs.readFileSync(path.join(ROOT, HUD_REL), 'utf8'), env.ctx);
  await flush(env);

  const rootEl = env.document.getElementById('ag-prism-quota-hud');
  const localBtn = rootEl.querySelectorAll('.agq-local')[0];
  assert.ok(localBtn, 'localOnly toggle button must exist');
  assert.equal(rRemote.getAttribute('data-ag-prism-remote-hidden'), null);

  // 开启仅本机过滤
  localBtn.dispatch('click');
  assert.equal(localBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(rLocal.getAttribute('data-ag-prism-remote-hidden'), null, 'This computer row must stay visible');
  assert.equal(rRemote.getAttribute('data-ag-prism-remote-hidden'), '1', 'remote row must be hidden');
  assert.equal(rRemoteSel.getAttribute('data-ag-prism-remote-hidden'), null, 'selected row must never be hidden');
  assert.equal(JSON.parse(env.storage.get('ag-prism:quotaHud.v1')).localOnly, true);

  // 销毁时恢复所有行
  env.win.__agPrismQuotaHud.destroy();
  assert.equal(rRemote.getAttribute('data-ag-prism-remote-hidden'), null, 'destroy must unhide remote rows');
});
