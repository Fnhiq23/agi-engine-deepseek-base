/**
 * 浏览器 API 桩 —— 让从前端剥离的算法内核在 Cloudflare Worker（无 DOM）中可求值。
 * 必须在 import core.module.mjs 之前执行：installStubs(globalThis)。
 *
 * 设计原则：
 *  - 算法内核的顶层 IIFE 里有大量 DOM 绑定（addEventListener/render），桩让它们静默 no-op；
 *  - 确定性算法本身（CortexBrain/CognitionBase/...）不依赖真实 DOM 返回值，桩足够；
 *  - 不提供真实存储/网络语义——存储与 LLM 已移出内核（前端 Key 直连、后端仅算法）。
 */

const noop = () => {};
const makeEl = () => ({
  style: {}, dataset: {},
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  setAttribute: noop, getAttribute: () => null, removeAttribute: noop, hasAttribute: () => false,
  addEventListener: noop, removeEventListener: noop, appendChild: noop, removeChild: noop,
  insertBefore: noop, querySelector: () => null, querySelectorAll: () => [],
  innerHTML: '', textContent: '', value: '', checked: false, disabled: false,
  focus: noop, blur: noop, click: noop, scrollIntoView: noop, getContext: () => null,
  children: [], parentNode: null, firstChild: null, lastChild: null,
});
const noopEl = makeEl();

export function installStubs(g) {
  if (g.__AGI_STUBS_INSTALLED__) return g;
  g.__AGI_STUBS_INSTALLED__ = true;
  g.console = g.console || console;
  g.AGI_LANG = g.AGI_LANG || 'zh-CN';
  g.GAME = g.GAME || {};
  g.document = {
    getElementById: () => noopEl, querySelector: () => noopEl, querySelectorAll: () => [],
    createElement: () => makeEl(), createTextNode: () => makeEl(),
    addEventListener: noop, removeEventListener: noop,
    body: noopEl, head: noopEl, documentElement: noopEl, readyState: 'complete',
    title: '',
  };
  g.window = g.window || {};
  Object.assign(g.window, {
    addEventListener: noop, removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }),
    location: g.window.location || { href: 'https://localhost/', search: '', protocol: 'https:' },
    requestAnimationFrame: (f) => (typeof setTimeout !== 'undefined' ? setTimeout(f, 0) : 0),
  });
  g.location = g.location || g.window.location;
  g.navigator = g.navigator || { userAgent: 'worker', language: 'zh-CN' };
  g.localStorage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop, key: () => null, length: 0 };
  g.sessionStorage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop };
  g.indexedDB = { open: () => ({ onsuccess: null, onerror: null, onupgradeneeded: null }) };
  g.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  g.AbortController = g.AbortController || class { constructor(){ this.signal = {}; } abort() {} };
  g.URLSearchParams = g.URLSearchParams || class { constructor(){} get(){return null;} set(){} append(){} toString(){return '';} };
  g.CustomEvent = g.CustomEvent || class { constructor(t,o){ this.type=t; Object.assign(this,o||{}); } };
  g.Event = g.Event || class { constructor(t){ this.type=t; } };
  g.getComputedStyle = () => ({ getPropertyValue: () => '' });
  g.matchMedia = g.window.matchMedia;
  g.alert = noop; g.confirm = () => false; g.prompt = () => null;
  g.history = { pushState: noop, replaceState: noop, go: noop, back: noop };
  g.requestAnimationFrame = g.window.requestAnimationFrame;
  g.cancelAnimationFrame = noop;
  g.WebSocket = g.WebSocket || class { constructor(){ this.readyState=0; } send(){} close(){} addEventListener(){} };
  return g;
}
