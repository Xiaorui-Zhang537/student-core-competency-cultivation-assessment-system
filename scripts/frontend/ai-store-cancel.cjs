// Exercise the real Pinia store with synthetic stream callbacks and a fake clock.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../../frontend');
const fromFrontend = name => require(path.join(root, 'node_modules', name));
const pinia = fromFrontend('pinia');
const code = fromFrontend('esbuild').buildSync({
  entryPoints: [path.join(root, 'src/stores/ai.ts')],
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['pinia', 'vue', '@/*'],
}).outputFiles[0].text;

function fixture() {
  const module = { exports: {} };
  const calls = [], notices = [], timers = new Map();
  let timerId = 0, resolveFallback;
  const fallbackCalls = [];
  const api = {
    chatStream(payload, callbacks) {
      const controller = new AbortController();
      calls.push({ payload, callbacks, controller });
      return controller;
    },
    chat(payload, signal) {
      fallbackCalls.push({ payload, signal });
      return new Promise(resolve => { resolveFallback = resolve; });
    },
  };
  vm.runInNewContext(code, {
    module, AbortController,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    require(name) {
      if (name === '@/api/ai.api') return { aiApi: api };
      if (name === '@/stores/ui') return { useUIStore: () => ({ showNotification: x => notices.push(x) }) };
      if (name === '@/utils/api-handler') return { handleApiCall: call => call() };
      return fromFrontend(name);
    },
  });
  pinia.setActivePinia(pinia.createPinia());
  const store = module.exports.useAIStore();
  store.activeConversationId = 7;
  store.conversations.push({ id: 7, title: 'Fixture', model: store.model });
  function flushTimers() {
    while (timers.size) {
      const [id, run] = timers.entries().next().value;
      timers.delete(id);
      run();
    }
  }
  return { store, calls, notices, timers, flushTimers, fallbackCalls,
    resolveFallback(value) { resolveFallback(value); },
    messages: () => store.messagesByConvId['7'],
    send: text => store.sendMessageStream({ content: text }) };
}

const turn = () => new Promise(resolve => setImmediate(resolve));
const track = promise => {
  let settled = false;
  promise.then(() => { settled = true; });
  return () => settled;
};

async function main() {
  const f = fixture();
  f.store.saveDraft(7, 'draft to keep');
  f.store.addPendingAttachment(7, 99);
  const stopped = track(f.send('first'));
  const old = f.calls[0];
  old.callbacks.onToken('visible');
  old.callbacks.onToken(' queued');
  f.store.abortStream();
  await turn();
  assert.equal(stopped(), true, 'Stop must release the waiting send');
  assert.equal(old.controller.signal.aborted, true);
  assert.equal(f.store.streaming, false);
  assert.equal(f.timers.size, 0);
  assert.equal(f.messages().at(-1).content, 'visible');
  assert.equal(f.messages().at(-1).streaming, false);
  assert.equal(f.store.draftsByConvId['7'], 'draft to keep');
  assert.equal(f.store.pendingAttachmentIds['7'][0], 99);

  const normal = track(f.send('second'));
  const fresh = f.calls.at(-1);
  assert.equal(fresh.payload.messages.some(m => m.content === 'visible'), false);
  old.callbacks.onMeta({ conversationId: 70 });
  old.callbacks.onToken('stale');
  old.callbacks.onDone({ messageId: 707, fullText: 'stale' });
  old.callbacks.onError('stale error');
  assert.equal(f.store.streaming, true);
  assert.equal(f.store.messagesByConvId['70'], undefined);
  assert.equal(f.notices.length, 0);
  assert.equal(f.messages().at(-1).content, '');
  fresh.callbacks.onToken('normal');
  fresh.callbacks.onToken(' reply');
  fresh.callbacks.onDone({ messageId: 42, fullText: 'normal reply' });
  await turn();
  assert.equal(normal(), false, 'the send stays pending until display finishes');
  f.flushTimers();
  await turn();
  assert.equal(normal(), true);
  assert.equal(f.store.streaming, false);
  assert.equal(f.messages().at(-1).id, 42);
  assert.equal(f.messages().at(-1).content, 'normal reply');
  assert.equal(f.store.draftsByConvId['7'], '');
  assert.equal(f.store.pendingAttachmentIds['7'].length, 0);

  const idle = track(f.send('stop before text'));
  f.store.abortStream();
  f.store.abortStream();
  await turn();
  assert.equal(idle(), true);
  assert.equal(f.messages().at(-1).role, 'user');

  const finishedOnWire = track(f.send('stop while rendering'));
  const draining = f.calls.at(-1).callbacks;
  draining.onToken('keep');
  draining.onToken(' queued');
  draining.onDone({ messageId: 303, fullText: 'keep queued' });
  f.store.abortStream();
  await turn();
  assert.equal(finishedOnWire(), true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.messages().at(-1).content, 'keep');
  assert.notEqual(f.messages().at(-1).id, 303);

  const failed = track(f.send('third'));
  const failing = f.calls.at(-1).callbacks;
  failing.onToken('partial');
  failing.onToken(' queued');
  failing.onError('回复在生成完成前结束，请重试');
  f.flushTimers();
  await turn();
  assert.equal(failed(), true);
  assert.equal(f.store.streaming, false);
  assert.equal(f.messages().at(-1).content, 'partial');
  assert.equal(f.messages().at(-1).streaming, false);
  assert.equal(f.notices.length, 1);
  assert.equal(f.fallbackCalls.length, 0);

  const retry = track(f.send('fallback'));
  f.calls.at(-1).callbacks.onError('network');
  assert.equal(f.fallbackCalls.length, 1);
  f.store.abortStream();
  await turn();
  assert.equal(retry(), true);
  assert.equal(f.fallbackCalls[0].signal.aborted, true);
  const next = track(f.send('after fallback'));
  const another = f.calls.at(-1).callbacks;
  f.resolveFallback({ answer: 'old fallback', messageId: 87 });
  await turn();
  assert.equal(next(), false);
  assert.equal(f.store.streaming, true);
  assert.equal(f.messages().at(-1).content, '');
  assert.equal(f.notices.length, 1);
  another.onDone({ messageId: 43, fullText: 'new answer' });
  await turn();
  assert.equal(next(), true);
  assert.equal(f.messages().at(-1).content, 'new answer');

  const ordinaryFallback = track(f.send('network retry that completes'));
  f.calls.at(-1).callbacks.onError('network');
  f.resolveFallback({ answer: 'normal fallback', messageId: 44 });
  await turn();
  assert.equal(ordinaryFallback(), true);
  assert.equal(f.messages().at(-1).content, 'normal fallback');
  assert.equal(f.store.streaming, false);

  console.log('AI store: stop before/during/after tokens, stale callbacks, completion, error, and fallback passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
