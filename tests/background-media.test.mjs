// v0.1.32：媒体捕获列表跨 SW 重启持久（storage.session）。
// 用内存版 chrome.storage 桩模拟：report 后以全新模块实例（内存 Map 清零）
// 重新 list，资源必须还在——这正是 service worker 被杀后唤醒的情形。
import { test } from 'node:test';
import assert from 'node:assert/strict';

function makeChromeStub() {
  const localStore = new Map();
  const sessionStore = new Map();
  const area = (store) => ({
    get: async (key) => {
      if (key === null || key === undefined) return Object.fromEntries(store);
      const keys = Array.isArray(key) ? key : [key];
      const out = {};
      for (const k of keys) if (store.has(k)) out[k] = store.get(k);
      return out;
    },
    set: async (obj) => { for (const [k, v] of Object.entries(obj)) store.set(k, v); },
    remove: async (key) => { for (const k of Array.isArray(key) ? key : [key]) store.delete(k); },
  });
  const on = { addListener: () => {} };
  return {
    storage: { local: area(localStore), session: area(sessionStore) },
    runtime: { onMessage: on, onInstalled: on },
    action: { onClicked: on },
    windows: { onBoundsChanged: on, onRemoved: on },
    contextMenus: { onClicked: on, create: () => {} },
    tabs: { onRemoved: on },
    webRequest: { onCompleted: on },
    commands: { onCommand: on },
  };
}

test('media list survives a service-worker restart (fresh module, same session storage)', async () => {
  globalThis.chrome = makeChromeStub();
  const bg1 = await import('../src/background.js?sw=1');
  const sender = { tab: { id: 42 } };
  const rep = await bg1.routeMessage(
    { type: 'nexora/media/report', payload: { resources: [{ url: 'https://cdn.x.com/v.mp4', name: 'v.mp4', kind: 'video', format: 'mp4' }] } },
    sender,
  );
  assert.equal(rep.ok, true);
  // 全新模块实例 = SW 重启，内存 Map 清零；session 存储是同一个桩。
  const bg2 = await import('../src/background.js?sw=2');
  const list = await bg2.routeMessage({ type: 'nexora/media/list', tabId: 42 }, {});
  assert.equal(list.ok, true);
  assert.equal(list.data.resources.length, 1);
  assert.equal(list.data.resources[0].url, 'https://cdn.x.com/v.mp4');
  // 清空后重启也不应复活。
  await bg2.routeMessage({ type: 'nexora/media/clear', tabId: 42 }, {});
  const bg3 = await import('../src/background.js?sw=3');
  const list2 = await bg3.routeMessage({ type: 'nexora/media/list', tabId: 42 }, {});
  assert.equal(list2.data.resources.length, 0);
  delete globalThis.chrome;
});

test('clear {all:true} after an SW restart also wipes the persisted layer', async () => {
  globalThis.chrome = makeChromeStub();
  const bg1 = await import('../src/background.js?sw=clear1');
  await bg1.routeMessage(
    { type: 'nexora/media/report', payload: { resources: [{ url: 'https://cdn.x.com/a.mp4', name: 'a.mp4', kind: 'video', format: 'mp4' }] } },
    { tab: { id: 7 } },
  );
  // SW 重启：新模块实例内存为空，clear all 必须连 session 持久层一起清，
  // 否则下次 list 时旧资源会从持久层复活。
  const bg2 = await import('../src/background.js?sw=clear2');
  await bg2.routeMessage({ type: 'nexora/media/clear', payload: { all: true } }, {});
  const bg3 = await import('../src/background.js?sw=clear3');
  const list = await bg3.routeMessage({ type: 'nexora/media/list', tabId: 7 }, {});
  assert.equal(list.data.resources.length, 0);
  delete globalThis.chrome;
});
