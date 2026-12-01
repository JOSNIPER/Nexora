import test from 'node:test';
import assert from 'node:assert/strict';


test('providers: a provider that never responds times out instead of hanging forever', async () => {
  const { callChatModel } = await import('../src/features/translate/providers.js');
  const hangingFetch = () => new Promise(() => {}); // 永不 settle，且不理会 abort
  const t0 = Date.now();
  await assert.rejects(
    () => callChatModel({ baseURL: 'https://x.example/v1', apiKey: 'k', model: 'm' }, [{ role: 'user', content: 'hi' }], hangingFetch, 60),
    /timed out/,
  );
  assert.ok(Date.now() - t0 < 3000, 'must reject promptly after the timeout');
});

test('google: a hung gtx request times out instead of hanging forever', async () => {
  const { googleTranslateText } = await import('../src/features/translate/google.js');
  const hangingFetch = () => new Promise(() => {});
  await assert.rejects(() => googleTranslateText('hello world', 'zh-CN', hangingFetch, 60), /超时/);
});

test('relay transport that never settles still times out (v0.1.38)', async () => {
  const P = await import('../src/features/translate/providers.js');
  P.setChatTransport(() => new Promise(() => {})); // 永不 settle：模拟 SW 被杀/响应丢失
  await assert.rejects(
    P.callChatModel({ id: 'x', baseURL: 'https://a/v1', apiKey: 'k', model: 'm' }, [{ role: 'user', content: 'hi' }], undefined, 60),
    /timed out/,
  );
  P.setChatTransport(null);
});
