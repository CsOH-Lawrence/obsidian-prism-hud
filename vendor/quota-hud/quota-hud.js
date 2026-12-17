// Obsidian Prism — Quota XP-Bar HUD (quota-hud.js)
// 屏幕右侧悬浮的「经验条」式配额剩余量指示器：每个配额池 × (5h / 周) 窗口各一条。
// - 数据源与 Studio 首页「配额」页一致：agPulseHost / __agPrismMetricsBridge / __agPrismMetricsCall / __agPrismTelemetry
// - 纯 DOM（createElement / textContent），不拼接 HTML 字符串；后台标签页暂停轮询；可拖拽、可折叠为竖向能量槽
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G || typeof document === 'undefined') return;

  const ROOT_ID = 'ag-prism-quota-hud';
  const STYLE_ID = 'ag-prism-quota-hud-css';
  const STORE_KEY = 'ag-prism:quotaHud.v1';
  const TICK_MS = 15000;
  const FETCH_EVERY_MS = 60000;
  const QUOTA_REFRESH_EVERY_MS = 60000;
  const FAIL_COOLDOWN_MS = 20000;
  const isFn = (v) => typeof v === 'function';
  const clamp01 = (n) => Math.max(0, Math.min(1, n));

  // 热替换：旧实例先彻底销毁
  try { (G.__agPrismQuotaHud || (typeof window !== 'undefined' && window.__agPrismQuotaHud))?.destroy?.(); } catch {}

  const CSS = [
    '#' + ROOT_ID + '{--qh-bg:rgba(14,14,18,.66);--qh-bd:rgba(255,255,255,.09);--qh-fg:#F2F2F5;--qh-mut:rgba(242,242,245,.56);--qh-track:rgba(255,255,255,.07);--qh-tick:rgba(0,0,0,.38);--qh-glass-in:rgba(255,255,255,.08);--qh-glass-bd:rgba(255,255,255,.16);',
    'position:fixed;right:12px;top:var(--qh-top,38%);z-index:2400;width:212px;padding:9px 10px 10px;box-sizing:border-box;border-radius:14px;',
    'background:var(--qh-bg);border:1px solid var(--qh-bd);color:var(--qh-fg);font:500 11px/1.25 var(--ag-cs-ui-font,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif);',
    'backdrop-filter:blur(14px) saturate(1.4);-webkit-backdrop-filter:blur(14px) saturate(1.4);box-shadow:0 10px 32px -12px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.06);',
    'opacity:.78;transition:opacity .25s ease,width .32s cubic-bezier(.22,1.1,.36,1),padding .32s ease,transform .32s cubic-bezier(.22,1.1,.36,1);user-select:none;-webkit-user-select:none;font-variant-numeric:tabular-nums}',
    '#' + ROOT_ID + ':hover,#' + ROOT_ID + '[data-dragging],#' + ROOT_ID + ':focus-within{opacity:1}',
    'html[data-ag-cs-theme="light"] #' + ROOT_ID + ',html>body:is(.theme-light,.light-theme,.light) #' + ROOT_ID + '{--qh-bg:rgba(255,255,255,.72);--qh-bd:rgba(15,23,42,.10);--qh-fg:#0F172A;--qh-mut:rgba(15,23,42,.55);--qh-track:rgba(15,23,42,.07);--qh-tick:rgba(255,255,255,.55);--qh-glass-in:rgba(15,23,42,.05);--qh-glass-bd:rgba(15,23,42,.16);box-shadow:0 10px 28px -14px rgba(15,23,42,.35),inset 0 1px 0 rgba(255,255,255,.8)}',
    '.agq-head{display:flex;align-items:center;gap:6px;margin:0 0 8px;cursor:grab;touch-action:none}',
    '#' + ROOT_ID + '[data-dragging] .agq-head{cursor:grabbing}',
    '.agq-title{flex:1;font-size:10px;font-weight:700;letter-spacing:.14em;color:var(--qh-mut);white-space:nowrap;overflow:hidden}',
    '.agq-btn{all:unset;display:inline-grid;place-items:center;width:18px;height:18px;border-radius:5px;color:var(--qh-mut);cursor:pointer;transition:background .15s,color .15s}',
    '.agq-btn:hover{background:var(--qh-track);color:var(--qh-fg)}.agq-btn:focus-visible{outline:2px solid var(--ag-cs-accent,#4F8BFF);outline-offset:1px}',
    '.agq-btn svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '.agq-btn[data-busy] svg{animation:agq-spin .9s linear infinite}',
    '.agq-list{display:flex;flex-direction:column;gap:9px}',
    '.agq-group,.agq-tubes{display:flex;flex-direction:column;gap:9px}',
    '.agq-glabel,.agq-cap{display:none}',
    ':is(.agq-row,.agq-group){--c1:#22D3EE;--c2:#4F8BFF;position:relative}',
    ':is(.agq-row,.agq-group)[data-kind="claude"]{--c1:#FBBF24;--c2:#F97316}',
    ':is(.agq-row,.agq-group)[data-kind="gemini-argon"]{--c1:#C084FC;--c2:#818CF8}',
    ':is(.agq-row,.agq-group)[data-kind="other"]{--c1:#5EEAD4;--c2:#10B981}',
    '.agq-row[data-warn="2"]{--c1:#FB7185;--c2:#E11D48}',
    '.agq-meta{display:flex;align-items:baseline;gap:6px;margin:0 0 4px}',
    '.agq-lv{flex:none;min-width:22px;padding:1px 4px;border-radius:4px;font-size:9px;font-weight:800;letter-spacing:.06em;text-align:center;color:#0B0B0F;background:linear-gradient(135deg,var(--c1),var(--c2));box-shadow:0 0 10px -2px var(--c2)}',
    '.agq-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--qh-fg);opacity:.9}',
    '.agq-pct{flex:none;font-weight:700;font-size:12px;color:var(--qh-fg)}',
    '.agq-row[data-warn="2"] .agq-pct{color:var(--c1)}',
    '.agq-bar{position:relative;height:9px;border-radius:5px;background:var(--qh-track);overflow:hidden;box-shadow:inset 0 1px 2px rgba(0,0,0,.35);isolation:isolate}',
    '.agq-ghost,.agq-fill{position:absolute;left:0;top:0;bottom:0;width:calc(var(--p,0) * 100%);border-radius:inherit}',
    '.agq-ghost{background:rgba(255,255,255,.55);transition:width .7s cubic-bezier(.4,0,.2,1) .55s}',
    '.agq-fill{overflow:hidden;background:linear-gradient(90deg,var(--c2),var(--c1));box-shadow:0 0 12px -1px var(--c1);transition:width .9s cubic-bezier(.22,1.15,.36,1)}',
    '.agq-fill::before{content:"";position:absolute;inset:0 0 50% 0;border-radius:inherit;background:linear-gradient(rgba(255,255,255,.45),rgba(255,255,255,0))}',
    // 光泽扫过 + 液流微泡 + 末端能量高光（全部仅走 transform/opacity 合成层）
    '.agq-fill::after{content:"";position:absolute;top:0;bottom:0;left:0;width:48%;background:linear-gradient(100deg,rgba(255,255,255,0) 8%,rgba(255,255,255,.82) 50%,rgba(255,255,255,0) 92%);transform:translate3d(-120%,0,0);animation:agq-sweep 2.6s cubic-bezier(.45,.05,.25,1) infinite;will-change:transform;pointer-events:none}',
    '.agq-group:nth-child(1) .agq-row:nth-child(2) .agq-fill::after{animation-delay:.22s}',
    '.agq-group:nth-child(2) .agq-row:nth-child(1) .agq-fill::after{animation-delay:.44s}',
    '.agq-group:nth-child(2) .agq-row:nth-child(2) .agq-fill::after{animation-delay:.66s}',
    '.agq-liq{display:block;position:absolute;inset:0;overflow:hidden;border-radius:inherit;pointer-events:none}',
    '.agq-flow-h{position:absolute;inset:0;width:200%;background:repeating-linear-gradient(115deg,rgba(255,255,255,0) 0 16px,rgba(255,255,255,.22) 22px,rgba(255,255,255,0) 28px);animation:agq-flow 2.8s linear infinite;will-change:transform;pointer-events:none}',
    '.agq-bub{position:absolute;top:50%;left:-6px;width:4px;height:4px;margin-top:-2px;border-radius:50%;background:rgba(255,255,255,.85);box-shadow:0 0 5px rgba(255,255,255,.8);opacity:0;animation:agq-drift 2.6s ease-in infinite;will-change:transform,opacity}',
    '.agq-bub:nth-child(2){top:28%;width:2.5px;height:2.5px;margin-top:-1.25px;animation-duration:3.3s;animation-delay:.9s}',
    '.agq-bub:nth-child(3){top:72%;width:3px;height:3px;margin-top:-1.5px;animation-duration:2.9s;animation-delay:1.7s}',
    '.agq-tip{position:absolute;top:-1px;bottom:-1px;right:0;width:12px;border-radius:inherit;background:radial-gradient(circle at 100% 50%,rgba(255,255,255,.98),rgba(255,255,255,0) 78%);box-shadow:0 0 10px 2px var(--c1);animation:agq-tip 1.9s ease-in-out infinite;will-change:opacity,transform;pointer-events:none}',
    '.agq-row[data-empty] :is(.agq-tip,.agq-liq){display:none}',
    '.agq-row[data-warn="2"] .agq-fill{animation:agq-pulse 1.6s ease-in-out infinite}',
    '.agq-wave{display:none}',
    '.agq-ticks{position:absolute;inset:0;pointer-events:none;border-radius:inherit;background:repeating-linear-gradient(90deg,transparent 0 calc(10% - 1px),var(--qh-tick) calc(10% - 1px) 10%)}',
    '.agq-sub{height:0;overflow:hidden;opacity:0;font-size:10px;color:var(--qh-mut);transition:height .22s ease,opacity .22s ease,margin .22s ease}',
    '#' + ROOT_ID + ':hover .agq-sub{height:13px;opacity:1;margin-top:3px}',
    '.agq-empty{padding:4px 0 2px;color:var(--qh-mut);font-size:10.5px}',
    // 折叠：液态玻璃竖管（玻璃管身 + 流动波面 + 上浮气泡 + 高光反射），底部组昵称
    '#' + ROOT_ID + '[data-collapsed]{width:auto;padding:8px 10px 9px}',
    '#' + ROOT_ID + '[data-collapsed] .agq-title,#' + ROOT_ID + '[data-collapsed] .agq-refresh,#' + ROOT_ID + '[data-collapsed] .agq-local{display:none}',
    '#' + ROOT_ID + '[data-collapsed] .agq-head{justify-content:center;margin-bottom:7px}',
    '#' + ROOT_ID + '[data-collapsed] .agq-list{flex-direction:row;gap:12px;justify-content:center}',
    '#' + ROOT_ID + '[data-collapsed] .agq-group{align-items:center;gap:5px}',
    '#' + ROOT_ID + '[data-collapsed] .agq-tubes{flex-direction:row;gap:6px}',
    '#' + ROOT_ID + '[data-collapsed] :is(.agq-meta,.agq-sub,.agq-empty){display:none}',
    '#' + ROOT_ID + '[data-collapsed] .agq-cap{display:block;margin-top:4px;font-size:9px;font-weight:700;letter-spacing:.04em;text-align:center;color:var(--qh-mut)}',
    '#' + ROOT_ID + '[data-collapsed] .agq-glabel{display:block;font-size:10.5px;font-weight:800;letter-spacing:.08em;white-space:nowrap;background:linear-gradient(90deg,var(--c2),var(--c1));-webkit-background-clip:text;background-clip:text;color:transparent}',
    '#' + ROOT_ID + '[data-collapsed] .agq-bar{width:14px;height:88px;border-radius:7px;background:linear-gradient(90deg,rgba(255,255,255,.03),var(--qh-glass-in) 50%,rgba(255,255,255,.02));border:1px solid var(--qh-glass-bd);box-shadow:inset 0 0 7px rgba(0,0,0,.38),0 3px 10px -5px rgba(0,0,0,.55)}',
    '#' + ROOT_ID + '[data-collapsed] :is(.agq-ghost,.agq-fill){top:auto;width:auto;right:0;height:calc(var(--p,0) * 100%);transition-property:height;border-radius:0 0 6px 6px}',
    '#' + ROOT_ID + '[data-collapsed] .agq-ghost{background:rgba(255,255,255,.26)}',
    '#' + ROOT_ID + '[data-collapsed] .agq-fill{overflow:visible;background:linear-gradient(0deg,var(--c2),var(--c1));box-shadow:inset 3px 0 5px -3px rgba(255,255,255,.55),inset -3px 0 6px -2px rgba(0,0,0,.32),0 0 14px -3px var(--c1)}',
    '#' + ROOT_ID + '[data-collapsed] .agq-fill::before,#' + ROOT_ID + '[data-collapsed] .agq-fill::after{display:none}',
    '#' + ROOT_ID + '[data-collapsed] .agq-liq{display:block;position:absolute;inset:0;overflow:hidden;border-radius:inherit}',
    '#' + ROOT_ID + '[data-collapsed] .agq-flow-h{display:none}',
    '#' + ROOT_ID + '[data-collapsed] .agq-bub{top:auto;bottom:-4px;left:28%;margin-top:0;animation-name:agq-rise;animation-duration:3.4s}',
    '#' + ROOT_ID + '[data-collapsed] .agq-bub:nth-child(2){left:58%;animation-duration:4.2s;animation-delay:1.3s}',
    '#' + ROOT_ID + '[data-collapsed] .agq-bub:nth-child(3){left:40%;animation-duration:3.8s;animation-delay:2.4s}',
    '#' + ROOT_ID + '[data-collapsed] .agq-tip{top:-2px;bottom:auto;left:1px;right:1px;width:auto;height:4px;background:radial-gradient(ellipse at 50% 50%,rgba(255,255,255,.75),rgba(255,255,255,0) 75%)}',
    '#' + ROOT_ID + '[data-collapsed] .agq-wave{display:block;position:absolute;left:0;top:-5px;width:200%;height:6px;background:var(--c1);',
    "-webkit-mask:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 6' preserveAspectRatio='none'%3E%3Cpath d='M0 3Q3.5 0 7 3T14 3T21 3T28 3V6H0Z'/%3E%3C/svg%3E\") 0 0/100% 100% no-repeat;",
    "mask:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 6' preserveAspectRatio='none'%3E%3Cpath d='M0 3Q3.5 0 7 3T14 3T21 3T28 3V6H0Z'/%3E%3C/svg%3E\") 0 0/100% 100% no-repeat;",
    'animation:agq-flow 2.6s linear infinite;will-change:transform}',
    '#' + ROOT_ID + '[data-collapsed] .agq-wave-b{top:-7px;opacity:.45;animation-duration:3.9s;animation-direction:reverse}',
    '#' + ROOT_ID + '[data-collapsed] .agq-row[data-empty] :is(.agq-wave,.agq-liq){display:none}',
    '#' + ROOT_ID + '[data-collapsed] .agq-ticks{z-index:2;background:radial-gradient(ellipse 70% 10% at 50% 3%,rgba(255,255,255,.32),transparent 100%),linear-gradient(90deg,rgba(255,255,255,0) 12%,rgba(255,255,255,.42) 22%,rgba(255,255,255,.08) 36%,rgba(255,255,255,0) 58%,rgba(255,255,255,.14) 84%,rgba(255,255,255,0) 96%)}',
    '@keyframes agq-sweep{0%{transform:translate3d(-110%,0,0)}55%,100%{transform:translate3d(220%,0,0)}}',
    '@keyframes agq-drift{0%{transform:translate3d(0,0,0) scale(.6);opacity:0}18%{opacity:.8}100%{transform:translate3d(175px,0,0) scale(1);opacity:0}}',
    '@keyframes agq-tip{0%,100%{opacity:.55;transform:scale(1)}50%{opacity:1;transform:scale(1.12)}}',
    // 折叠态玻璃管：自下而上掠过的镜面光泽，四根管依次错峰
    '#' + ROOT_ID + '[data-collapsed] .agq-bar::after{content:"";position:absolute;left:-2px;right:-2px;top:100%;height:42%;z-index:3;pointer-events:none;background:linear-gradient(0deg,rgba(255,255,255,0) 8%,rgba(255,255,255,.62) 50%,rgba(255,255,255,0) 92%);transform:translate3d(0,0,0) skewY(-18deg);animation:agq-sweep-v 4.2s cubic-bezier(.45,.05,.25,1) infinite;will-change:transform}',
    '#' + ROOT_ID + '[data-collapsed] .agq-group:nth-child(1) .agq-row:nth-child(2) .agq-bar::after{animation-delay:.22s}',
    '#' + ROOT_ID + '[data-collapsed] .agq-group:nth-child(2) .agq-row:nth-child(1) .agq-bar::after{animation-delay:.44s}',
    '#' + ROOT_ID + '[data-collapsed] .agq-group:nth-child(2) .agq-row:nth-child(2) .agq-bar::after{animation-delay:.66s}',
    '@keyframes agq-sweep-v{0%{transform:translate3d(0,0,0) skewY(-18deg)}50%,100%{transform:translate3d(0,-370%,0) skewY(-18deg)}}',
    '@keyframes agq-flow{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}',
    '@keyframes agq-rise{0%{transform:translate3d(0,0,0) scale(.5);opacity:0}15%{opacity:.85}100%{transform:translate3d(1px,-84px,0) scale(1);opacity:0}}',
    '@keyframes agq-pulse{0%,100%{opacity:1}50%{opacity:.72}}',
    '@keyframes agq-spin{to{transform:rotate(360deg)}}',
    '@media (prefers-reduced-motion:reduce){#' + ROOT_ID + ' *,#' + ROOT_ID + ' *::after{animation:none!important;transition:none!important}}',
    'html[data-ag-cs-motion="off"] #' + ROOT_ID + ' *,html[data-ag-cs-motion="off"] #' + ROOT_ID + ' *::after{animation:none!important}',
    '.agq-btn[aria-pressed="true"]{color:var(--ag-cs-accent,#22D3EE);background:var(--qh-track)}',
    '[data-testid="conversation-row-sidebar"][data-ag-prism-remote-hidden="1"]{display:none!important}',
  ].join('');

  const KIND_NAME = { gemini: 'Gemini', 'gemini-argon': 'Gemini Argon', claude: 'Claude / GPT' };
  // 中文界面下折叠态的组昵称
  const KIND_NICK_ZH = { gemini: '哈吉米', 'gemini-argon': '哈吉米', claude: '克劳德' };
  const KIND_ORDER = { gemini: 0, 'gemini-argon': 1, claude: 2, other: 3 };

  // 与 Prism ui-runtime.getLang 保持一致：配置的具体语言 > 系统语言（navigator）> en；不读宿主 <html lang>（Antigravity 恒为 en）
  const isZh = () => {
    try {
      const pick = (v) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'auto' ? v.trim() : '');
      const api = G.__agPrism || G.__agClaudeStyle || (typeof window !== 'undefined' && (window.__agPrism || window.__agClaudeStyle));
      const cfg = api?.getState?.()?.cfg;
      const nav = typeof navigator !== 'undefined' ? navigator.language || navigator.languages?.[0] : '';
      const l = String(pick(cfg?.language) || pick(cfg?.lang) || nav || 'en').toLowerCase();
      return /^(?:zh|yue)|cantonese/.test(l);
    } catch { return false; }
  };
  const T = () => (isZh()
    ? { title: '配额余量', refresh: '刷新配额', localOn: '仅显示本机会话（点击恢复全部）', localOff: '只看本机 (This computer)', collapse: '折叠', expand: '展开', wait: '等待配额数据…', none: '暂无配额数据', resetIn: '后重置', resetSoon: '即将重置', wk: '周', h5: '5H', left: '剩余' }
    : { title: 'QUOTA', refresh: 'Refresh quotas', localOn: 'This computer only (click to show all)', localOff: 'Filter sidebar: This computer only', collapse: 'Collapse', expand: 'Expand', wait: 'Waiting for quota data…', none: 'No quota data yet', resetIn: '', resetSoon: 'Resetting soon', wk: 'WK', h5: '5H', left: 'left' });

  const fmtEta = (ms, zh) => {
    const s = Math.max(60, Math.round(ms / 1000));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (zh) return d > 0 ? `${d}天${h}小时` : h > 0 ? `${h}小时${m}分` : `${m}分钟`;
    return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  };

  const svg = (d) => {
    const NS = 'http://www.w3.org/2000/svg';
    if (!isFn(document.createElementNS)) return el('span', '', '•');
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    for (const p of d) {
      const el = document.createElementNS(NS, 'path');
      el.setAttribute('d', p);
      s.appendChild(el);
    }
    return s;
  };
  const ICON_REFRESH = ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 4v5h-5'];
  const ICON_LOCAL = ['M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M2 19h20'];
  const ICON_COLLAPSE = ['M9 6l6 6-6 6'];
  const ICON_EXPAND = ['M15 6l-6 6 6 6'];

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const loadPrefs = () => {
    try {
      const raw = G.localStorage?.getItem(STORE_KEY);
      const p = raw ? JSON.parse(raw) : null;
      return {
        top: typeof p?.top === 'number' && p.top >= 0 && p.top <= 92 ? p.top : 38,
        collapsed: p?.collapsed === true,
        localOnly: p?.localOnly === true,
      };
    } catch { return { top: 38, collapsed: false, localOnly: false }; }
  };
  const savePrefs = (prefs) => {
    try { G.localStorage?.setItem(STORE_KEY, JSON.stringify({ top: Math.round(prefs.top * 10) / 10, collapsed: !!prefs.collapsed, localOnly: !!prefs.localOnly })); } catch {}
  };

  function createQuotaHud() {
    const win = typeof window !== 'undefined' ? window : G;
    const prefs = loadPrefs();
    let destroyed = false;
    let snap = null;
    let loading = false;
    let lastFetchAt = 0;
    let lastQuotaRefreshAt = 0;
    let lastFailAt = 0;
    let bindingSeq = 0;
    let tickTimer = 0;
    let firstTimer = 0;
    let mqSyncTimer = 0;
    let mqUnsub = null;
    let lastMqTs = 0;
    let sbObs = null;
    let sbTimer = 0;
    const rows = new Map(); // key -> { row, fill, ghost, pct, sub, cap, name, lv, last }
    const groupsEls = new Map(); // kind|name -> { node, tubes, glabel, rows }

    const usageCore = () => G.__agCsUsageCore || win.__agCsUsageCore || null;

    // ── DOM（document-start 时 head/documentElement 可能尚为 null，延后至 ensureMounted 再挂载） ──
    let styleEl = document.getElementById?.(STYLE_ID) || null;
    if (!styleEl) {
      styleEl = el('style');
      styleEl.id = STYLE_ID;
      styleEl.setAttribute('data-ag-owned', '1');
    }
    styleEl.textContent = CSS;

    document.getElementById?.(ROOT_ID)?.remove?.();
    const rootEl = el('div');
    rootEl.id = ROOT_ID;
    for (const [k, v] of [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-no-translate', 'true'], ['role', 'complementary']]) rootEl.setAttribute(k, v);
    rootEl.style.setProperty('--qh-top', prefs.top + '%');
    if (prefs.collapsed) rootEl.setAttribute('data-collapsed', '');

    const head = el('div', 'agq-head');
    const title = el('span', 'agq-title');
    const localBtn = el('button', 'agq-btn agq-local');
    localBtn.type = 'button';
    localBtn.appendChild(svg(ICON_LOCAL));
    const refreshBtn = el('button', 'agq-btn agq-refresh');
    refreshBtn.type = 'button';
    refreshBtn.appendChild(svg(ICON_REFRESH));
    const foldBtn = el('button', 'agq-btn agq-fold');
    foldBtn.type = 'button';
    head.append(title, localBtn, refreshBtn, foldBtn);
    const list = el('div', 'agq-list');
    rootEl.append(head, list);

    const mountTarget = () => document.body || document.documentElement;
    const ensureMounted = () => {
      if (destroyed) return;
      const headOrRoot = document.head || document.documentElement;
      if (!styleEl.isConnected && headOrRoot) headOrRoot.appendChild(styleEl);
      if (!rootEl.isConnected) mountTarget()?.appendChild(rootEl);
    };

    const applyChrome = () => {
      const t = T();
      title.textContent = t.title;
      rootEl.setAttribute('aria-label', t.title);
      refreshBtn.title = t.refresh;
      refreshBtn.setAttribute('aria-label', t.refresh);
      localBtn.setAttribute('aria-pressed', String(!!prefs.localOnly));
      localBtn.title = prefs.localOnly ? t.localOn : t.localOff;
      localBtn.setAttribute('aria-label', localBtn.title);
      const collapsed = rootEl.hasAttribute('data-collapsed');
      foldBtn.replaceChildren(svg(collapsed ? ICON_EXPAND : ICON_COLLAPSE));
      foldBtn.title = collapsed ? t.expand : t.collapse;
      foldBtn.setAttribute('aria-label', foldBtn.title);
      foldBtn.setAttribute('aria-expanded', String(!collapsed));
      if (loading) refreshBtn.setAttribute('data-busy', '');
      else refreshBtn.removeAttribute('data-busy');
    };

    // ── 数据 ──
    const withTimeout = (fn, ms, onTimeout) => new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => { try { onTimeout?.(); } catch {} done(null); }, ms);
      Promise.resolve().then(fn).then((v) => done(v || null), () => done(null));
    });
    const hasQuotas = (s) => {
      const qw = usageCore()?.quotaWindows;
      return Array.isArray(s?.groups) && s.groups.some((g) => g && (!qw || qw(g).length > 0));
    };
    const callBinding = (input) => {
      const k = '__agPrismMetricsResolve', reqId = 900000000 + (++bindingSeq), prev = win[k];
      let cb, done;
      const restore = () => { if (!done) { done = 1; if (win[k] === cb) { if (prev !== undefined) win[k] = prev; else delete win[k]; } } };
      return withTimeout(() => new Promise((res) => {
        win[k] = cb = (id, p) => (id === reqId ? (restore(), res(p && typeof p === 'object' ? p : null)) : isFn(prev) && prev(id, p));
        try { win.__agPrismMetricsCall(JSON.stringify({ id: reqId, input })); } catch { restore(); res(null); }
      }), 10500, restore);
    };

    const fetchSnapshot = async (force = false) => {
      if (destroyed || loading) return;
      const now = Date.now();
      if (!force && lastFailAt && now - lastFailAt < FAIL_COOLDOWN_MS) return;
      const quotaRefresh = force || now - lastQuotaRefreshAt > QUOTA_REFRESH_EVERY_MS;
      loading = true;
      applyChrome();
      try {
        const req = { conversationId: null, force: !!force, quotaRefresh, selectLatest: false };
        const host = win.agPulseHost, hm = host?.getMetrics, bridge = win.__agPrismMetricsBridge, tel = win.__agPrismTelemetry;
        let got = null;
        const pick = (v) => { if (hasQuotas(v)) got = v; };
        if (isFn(hm)) pick(await withTimeout(() => hm.call(host, req), host?.__prismFallback ? 10500 : 3500));
        if (!got && isFn(bridge?.getMetrics) && bridge !== host) pick(await withTimeout(() => bridge.getMetrics(req), 10500));
        if (!got && isFn(win.__agPrismMetricsCall)) pick(await callBinding(req));
        if (!got) pick(host?.getLatestSnapshot?.());
        if (!got) pick(bridge?.getLatestSnapshot?.());
        if (!got) pick(tel?.getLatestSnapshot?.());
        if (got) {
          snap = got;
          lastFetchAt = Date.now();
          if (quotaRefresh) lastQuotaRefreshAt = lastFetchAt;
          lastFailAt = 0;
        } else {
          lastFailAt = Date.now();
        }
      } catch {
        lastFailAt = Date.now();
      } finally {
        loading = false;
        if (!destroyed) render();
      }
    };

    const collectBars = () => {
      const uc = usageCore();
      const groups = Array.isArray(snap?.groups) ? snap.groups.filter(Boolean) : [];
      if (!uc?.quotaWindows) return [];
      const out = [];
      for (const g of groups) {
        let kind = uc.quotaGroupKind?.(g) || 'other';
        if (kind === 'other' && /neon|orchestrator|carbon|hydrogen/i.test(`${g.id || ''} ${g.name || ''}`)) kind = 'gemini';
        const name = KIND_NAME[kind] || String(g.name || g.id || 'Quota');
        for (const [wk, bucket] of uc.quotaWindows(g)) {
          const fc = uc.quotaForecast?.(bucket, wk);
          const rem = fc && Number.isFinite(fc.remaining) ? clamp01(fc.remaining) : uc.quotaRemaining?.(bucket);
          if (rem == null || !Number.isFinite(rem)) continue;
          out.push({ key: `${g.id || name}|${wk}`, kind, name, wk, rem, fc });
        }
      }
      // 当 Argon 本身没有独立周额度且其 5H 与 Gemini 完全同池时，合并为一条 Gemini 5H
      const argonHasWeekly = out.some((b) => b.kind === 'gemini-argon' && b.wk === 'weekly');
      const gem5h = !argonHasWeekly ? out.find((b) => b.kind === 'gemini' && b.wk === '5h') : null;
      const filtered = gem5h
        ? out.filter((b) => {
            if (b === gem5h) return true;
            if (b.wk !== '5h' || (b.kind !== 'gemini-argon' && b.kind !== 'gemini')) return true;
            const samePct = Math.round(b.rem * 100) === Math.round(gem5h.rem * 100);
            const rA = b.fc?.resetAtMs || 0;
            const rB = gem5h.fc?.resetAtMs || 0;
            const sameReset = (!rA && !rB) || Math.abs(rA - rB) <= 60000;
            return !(samePct && sameReset);
          })
        : out;
      filtered.sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.name.localeCompare(b.name) || (a.wk === '5h' ? -1 : 1));
      return filtered;
    };

    const render = () => {
      if (destroyed) return;
      ensureMounted();
      applyChrome();
      const t = T();
      const zh = isZh();
      const bars = collectBars();
      if (!bars.length) {
        rows.clear();
        groupsEls.clear();
        const msg = el('div', 'agq-empty', lastFailAt && !loading ? t.none : t.wait);
        list.replaceChildren(msg);
        return;
      }
      const seen = new Set();
      const seenGroups = new Set();
      const orderedGroups = [];
      for (const b of bars) {
        seen.add(b.key);
        // 按配额池分组：折叠态下每组竖向液态槽底部显示昵称（哈吉米 / 克劳德）
        const gKey = `${b.kind}|${b.name}`;
        let grp = groupsEls.get(gKey);
        if (!grp) {
          const node = el('div', 'agq-group');
          const tubes = el('div', 'agq-tubes');
          const glabel = el('div', 'agq-glabel');
          node.append(tubes, glabel);
          grp = { node, tubes, glabel, rows: [] };
          groupsEls.set(gKey, grp);
        }
        if (!seenGroups.has(gKey)) {
          seenGroups.add(gKey);
          grp.rows = [];
          orderedGroups.push(grp);
        }
        grp.node.setAttribute('data-kind', b.kind);
        grp.glabel.textContent = (zh ? KIND_NICK_ZH[b.kind] : '') || b.name;
        let r = rows.get(b.key);
        if (!r) {
          const row = el('div', 'agq-row');
          row.setAttribute('role', 'meter');
          row.setAttribute('aria-valuemin', '0');
          row.setAttribute('aria-valuemax', '100');
          const meta = el('div', 'agq-meta');
          const lv = el('span', 'agq-lv');
          const name = el('span', 'agq-name');
          const pct = el('span', 'agq-pct');
          meta.append(lv, name, pct);
          const bar = el('div', 'agq-bar');
          const ghost = el('i', 'agq-ghost');
          const fill = el('i', 'agq-fill');
          // 液态层：流动斜纹 + 气泡（裁剪在液体内）+ 末端高光 + 前后两层流动波面
          const liq = el('i', 'agq-liq');
          liq.append(el('i', 'agq-flow-h'), el('i', 'agq-bub'), el('i', 'agq-bub'), el('i', 'agq-bub'));
          fill.append(liq, el('i', 'agq-tip'), el('i', 'agq-wave agq-wave-b'), el('i', 'agq-wave'));
          bar.append(ghost, fill, el('i', 'agq-ticks'));
          const sub = el('div', 'agq-sub');
          const cap = el('div', 'agq-cap');
          row.append(meta, bar, sub, cap);
          r = { row, lv, name, pct, ghost, fill, sub, cap, last: null };
          rows.set(b.key, r);
        }
        grp.rows.push(r.row);
        const p = b.rem.toFixed(4);
        r.row.setAttribute('data-kind', b.kind);
        r.row.setAttribute('data-warn', b.rem <= 0.15 ? '2' : b.rem <= 0.35 ? '1' : '0');
        if (b.rem < 0.01) r.row.setAttribute('data-empty', ''); else r.row.removeAttribute('data-empty');
        r.lv.textContent = b.wk === 'weekly' ? t.wk : t.h5;
        r.cap.textContent = r.lv.textContent;
        r.name.textContent = b.name;
        const pctTxt = `${Math.round(b.rem * 100)}%`;
        r.pct.textContent = pctTxt;
        const resetIn = b.fc && b.fc.resetInMs > 0 ? b.fc.resetInMs : 0;
        const subTxt = resetIn > 0 ? (zh ? `${fmtEta(resetIn, true)}${t.resetIn}` : `Resets in ${fmtEta(resetIn, false)}`) : t.resetSoon;
        r.sub.textContent = subTxt;
        const label = `${grp.glabel.textContent} ${r.lv.textContent} · ${pctTxt} ${t.left} · ${subTxt}`;
        r.row.setAttribute('aria-valuenow', String(Math.round(b.rem * 100)));
        r.row.setAttribute('aria-label', label);
        r.row.title = label;
        // 「受击残影」：数值下降时白色残影延迟收缩；上升时直接跟随
        if (r.last == null || b.rem >= r.last) r.ghost.style.setProperty('--p', p);
        else requestAnimationFrame(() => r.ghost.style.setProperty('--p', p));
        if (r.last == null) {
          r.fill.style.setProperty('--p', '0');
          r.ghost.style.setProperty('--p', '0');
          requestAnimationFrame(() => requestAnimationFrame(() => { r.fill.style.setProperty('--p', p); r.ghost.style.setProperty('--p', p); }));
        } else {
          r.fill.style.setProperty('--p', p);
        }
        r.last = b.rem;
      }
      for (const k of [...rows.keys()]) if (!seen.has(k)) rows.delete(k);
      for (const k of [...groupsEls.keys()]) if (!seenGroups.has(k)) groupsEls.delete(k);
      const same = (parent, kids) => parent.children.length === kids.length && [...parent.children].every((n, i) => n === kids[i]);
      for (const g of orderedGroups) if (!same(g.tubes, g.rows)) g.tubes.replaceChildren(...g.rows);
      const gNodes = orderedGroups.map((g) => g.node);
      if (!same(list, gNodes)) list.replaceChildren(...gNodes);
    };

    // ── 侧栏「只看本机 (This computer)」过滤 ──
    const isLocalSidebarRow = (row) => {
      if (!row) return true;
      if (row.getAttribute?.('data-selected') === 'true') return true;
      const leaves = row.querySelectorAll?.('span,div,p');
      if (leaves && leaves.length) {
        for (const n of leaves) {
          if (/^(?:this computer|本机|此电脑)$/i.test((n.textContent || '').trim())) return true;
        }
        return false;
      }
      return /\bthis computer\b|本机|此电脑/i.test(row.textContent || '');
    };
    const syncSidebarFilter = () => {
      if (destroyed) return;
      try {
        const list = document.querySelectorAll?.('[data-testid="conversation-row-sidebar"]');
        if (!list) return;
        for (const row of list) {
          if (prefs.localOnly && !isLocalSidebarRow(row)) {
            if (row.getAttribute?.('data-ag-prism-remote-hidden') !== '1') row.setAttribute?.('data-ag-prism-remote-hidden', '1');
          } else if (row.getAttribute?.('data-ag-prism-remote-hidden') === '1') {
            row.removeAttribute?.('data-ag-prism-remote-hidden');
          }
        }
      } catch {}
    };
    const syncSidebarObserver = () => {
      if (!prefs.localOnly || destroyed) {
        try { sbObs?.disconnect?.(); } catch {}
        sbObs = null;
        return;
      }
      if (sbObs || typeof G.MutationObserver !== 'function') return;
      const host = document.querySelector?.('[data-testid="conversation-list-sidebar"]') || document.body;
      if (!host) return;
      try {
        sbObs = new G.MutationObserver(() => {
          if (destroyed || !prefs.localOnly || sbTimer) return;
          sbTimer = setTimeout(() => { sbTimer = 0; syncSidebarFilter(); }, 80);
        });
        sbObs.observe(host, { childList: true, subtree: true });
      } catch {}
    };

    // ── 交互：仅本机 / 刷新 / 折叠 / 纵向拖拽 ──
    localBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      prefs.localOnly = !prefs.localOnly;
      savePrefs(prefs);
      applyChrome();
      syncSidebarFilter();
      syncSidebarObserver();
    });
    refreshBtn.addEventListener('click', (e) => { e.stopPropagation(); void fetchSnapshot(true); });
    foldBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !rootEl.hasAttribute('data-collapsed');
      if (next) rootEl.setAttribute('data-collapsed', ''); else rootEl.removeAttribute('data-collapsed');
      prefs.collapsed = next;
      savePrefs(prefs);
      applyChrome();
    });

    let drag = null;
    const onMove = (e) => {
      if (!drag) return;
      const vh = Math.max(1, win.innerHeight || 1);
      const h = rootEl.offsetHeight || 0;
      const topPx = Math.max(8, Math.min(vh - h - 8, drag.startTop + (e.clientY - drag.startY)));
      prefs.top = (topPx / vh) * 100;
      rootEl.style.setProperty('--qh-top', prefs.top + '%');
    };
    const onUp = () => {
      if (!drag) return;
      drag = null;
      rootEl.removeAttribute('data-dragging');
      win.removeEventListener('pointermove', onMove, true);
      win.removeEventListener('pointerup', onUp, true);
      win.removeEventListener('pointercancel', onUp, true);
      savePrefs(prefs);
    };
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target?.closest?.('.agq-btn')) return;
      e.preventDefault();
      drag = { startY: e.clientY, startTop: rootEl.getBoundingClientRect().top };
      rootEl.setAttribute('data-dragging', '');
      win.addEventListener('pointermove', onMove, true);
      win.addEventListener('pointerup', onUp, true);
      win.addEventListener('pointercancel', onUp, true);
    });

    // ── 调度：后台标签页暂停 + 监听 Redux modelQuotaApi 更新立即同步 7d ──
    const readMqTs = () => {
      try {
        const ref = G.__agPrismStoreRef || win.__agPrismStoreRef;
        const st = typeof ref?.deref === 'function' ? ref.deref() : ref;
        const qs = st?.getState?.()?.modelQuotaApi?.queries;
        if (!qs || typeof qs !== 'object') return 0;
        let maxTs = Number(qs.all?.fulfilledTimeStamp || 0);
        for (const q of Object.values(qs)) {
          const ts = Number(q?.fulfilledTimeStamp || 0);
          if (ts > maxTs) maxTs = ts;
        }
        return Number.isFinite(maxTs) ? maxTs : 0;
      } catch { return 0; }
    };
    const attachMqWatcher = () => {
      if (destroyed || mqUnsub) return;
      try {
        const ref = G.__agPrismStoreRef || win.__agPrismStoreRef;
        const st = typeof ref?.deref === 'function' ? ref.deref() : ref;
        if (!st || typeof st.subscribe !== 'function') return;
        lastMqTs = readMqTs();
        mqUnsub = st.subscribe(() => {
          if (destroyed) return;
          const ts = readMqTs();
          if (ts > lastMqTs) {
            lastMqTs = ts;
            if (mqSyncTimer) clearTimeout(mqSyncTimer);
            mqSyncTimer = setTimeout(() => { mqSyncTimer = 0; if (!destroyed) void fetchSnapshot(true); }, 250);
          }
        });
      } catch {}
    };
    const tick = () => {
      if (destroyed) return;
      attachMqWatcher();
      if (prefs.localOnly) { syncSidebarFilter(); syncSidebarObserver(); }
      if (document.hidden) return;
      const ts = readMqTs();
      if (ts > lastMqTs) {
        lastMqTs = ts;
        void fetchSnapshot(true);
        return;
      }
      if (!snap || Date.now() - lastFetchAt >= FETCH_EVERY_MS) void fetchSnapshot(false);
      else render();
    };
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVis);
    tickTimer = setInterval(tick, TICK_MS);

    const start = () => {
      if (destroyed) return;
      ensureMounted();
      attachMqWatcher();
      syncSidebarFilter();
      syncSidebarObserver();
      render();
      // 等待遥测桥上线后再拉取首帧
      firstTimer = setTimeout(() => { firstTimer = 0; attachMqWatcher(); void fetchSnapshot(false); }, 1200);
    };
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });

    const destroy = () => {
      if (destroyed) return;
      destroyed = true;
      onUp();
      clearInterval(tickTimer);
      if (firstTimer) clearTimeout(firstTimer);
      if (mqSyncTimer) clearTimeout(mqSyncTimer);
      if (sbTimer) clearTimeout(sbTimer);
      try { sbObs?.disconnect?.(); } catch {}
      sbObs = null;
      try {
        for (const row of document.querySelectorAll?.('[data-testid="conversation-row-sidebar"][data-ag-prism-remote-hidden="1"]') || []) {
          row.removeAttribute?.('data-ag-prism-remote-hidden');
        }
      } catch {}
      try { mqUnsub?.(); } catch {}
      mqUnsub = null;
      document.removeEventListener('visibilitychange', onVis);
      rows.clear();
      groupsEls.clear();
      try { rootEl.remove(); } catch {}
      try { styleEl.remove(); } catch {}
      try { if (G.__agPrismQuotaHud === api) delete G.__agPrismQuotaHud; } catch {}
      try { if (win.__agPrismQuotaHud === api) delete win.__agPrismQuotaHud; } catch {}
    };

    const api = {
      destroy,
      refresh: () => fetchSnapshot(true),
      render,
      getDebugState: () => ({ destroyed, loading, hasSnap: !!snap, bars: rows.size, lastFetchAt, lastFailAt, prefs: { ...prefs } }),
    };
    return api;
  }

  // HUD 任何异常都不得中断同通道的 Studio 面板注入
  let hud = null;
  try { hud = createQuotaHud(); } catch { try { document.getElementById?.(ROOT_ID)?.remove?.(); } catch {} }
  if (!hud) return;
  G.__agPrismQuotaHud = hud;
  try { if (typeof window !== 'undefined') window.__agPrismQuotaHud = hud; } catch {}
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
