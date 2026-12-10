// Run after frontend dependencies are installed. The app module is compiled as-is;
// every HTTP response is synthetic and no request reaches a model or any network.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../../frontend');
const { buildSync } = require(path.join(root, 'node_modules/esbuild'));

const code = buildSync({
  entryPoints: [path.join(root, 'src/api/ai.api.ts')],
  bundle: true, format: 'cjs', platform: 'node', write: false, external: ['./config'],
}).outputFiles[0].text;

function fixture(respond) {
  const module = { exports: {} };
  const calls = [];
  vm.runInNewContext(code, {
    module, AbortController, TextDecoder,
    localStorage: { getItem: () => null },
    require(name) {
      assert.equal(name, './config');
      return { baseURL: '/fixture', api: {} };
    },
    async fetch(url, init) {
      assert.equal(url, '/fixture/ai/chat/stream');
      assert.equal(init.method, 'POST');
      calls.push(init.signal);
      return respond(init.signal);
    },
  });
  const events = [];
  const controller = module.exports.aiApi.chatStream({ messages: [{ role: 'user', content: 'fixture' }] }, {
    onMeta: data => events.push(['meta', data.conversationId]),
    onToken: text => events.push(['token', text]),
    onDone: data => events.push(['done', data.fullText]),
    onError: message => events.push(['error', message]),
  });
  return { controller, events, calls };
}

const frame = (name, data, newline = '\n') => ['event:' + name, 'data:' + JSON.stringify(data), '', ''].join(newline);
const bytes = input => new TextEncoder().encode(input);
const body = (input, { pieces = [input], keepOpen = false, cancel = () => {} } = {}) =>
  new Response(new ReadableStream({
    start(stream) {
      for (const piece of pieces) stream.enqueue(piece);
      if (!keepOpen) stream.close();
    },
    cancel,
  }), { headers: { 'Content-Type': 'text/event-stream' } });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, message) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(message);
    await pause(5);
  }
}

async function main() {
  const meta = { conversationId: 9, model: 'fixture-only' };
  const done = { messageId: 23, fullText: '分片🙂' };
  for (const separator of ['\n', '\r\n', '\r']) {
    const stream = bytes(frame('meta', meta, separator) + frame('token', { text: done.fullText }, separator)
        + frame('done', done, separator));
    const test = fixture(() => body(stream, { pieces: Array.from(stream, piece => Uint8Array.of(piece)) }));
    await until(() => test.events.some(([name]) => name === 'done'), 'fragmented ' + JSON.stringify(separator) + ' stream had no terminal callback');
    assert.deepEqual(test.events, [['meta', 9], ['token', '分片🙂'], ['done', '分片🙂']]);
    assert.equal(test.calls.length, 1);
  }

  let released = false;
  const tail = bytes(frame('done', done) + frame('token', { text: 'ignored after terminal' }) + frame('done', done));
  const terminal = fixture(() => body(tail, { keepOpen: true, cancel: () => { released = true; } }));
  await until(() => released, 'reader is not cancelled after done');
  assert.deepEqual(terminal.events, [['done', '分片🙂']]);

  const truncated = fixture(() => body(bytes(frame('token', { text: 'partial' }))));
  await until(() => truncated.events.some(([name]) => name === 'error'), 'EOF without a terminal event must report incomplete reply');
  assert.equal(truncated.events.filter(([name]) => name === 'error').length, 1);
  assert.equal(truncated.events.filter(([name]) => name === 'done').length, 0);
  assert.doesNotMatch(truncated.events[1][1], /流式连接中断|incomplete|chunked|network|failed to fetch|load failed|terminated/i,
    'silent EOF must not introduce another model request via the existing network fallback');

  const eventError = fixture(() => body(bytes(frame('error', { message: 'fixture SSE error' }))));
  await until(() => eventError.events.length, 'no application error callback');
  assert.deepEqual(eventError.events, [['error', 'fixture SSE error']]);

  const httpError = fixture(() => new Response(JSON.stringify({ message: 'fixture HTTP error' }), { status: 503 }));
  await until(() => httpError.events.length, 'no HTTP error callback');
  assert.deepEqual(httpError.events, [['error', 'fixture HTTP error']]);

  let transportAborted = false;
  const cancelled = fixture(signal => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(bytes(frame('token', { text: 'before stop' })));
      signal.addEventListener('abort', () => {
        transportAborted = true;
        stream.error(new DOMException('Stopped', 'AbortError'));
      }, { once: true });
    },
  })));
  await until(() => cancelled.events.length, 'no pre-abort token');
  cancelled.controller.abort();
  await pause(30);
  assert.equal(transportAborted, true);
  assert.deepEqual(cancelled.events, [['token', 'before stop']]);

  const initialAbort = fixture(async () => {
    await pause(10);
    return body(bytes(frame('done', done)));
  });
  initialAbort.controller.abort();
  await pause(30);
  assert.deepEqual(initialAbort.events, [], 'an already-stopped response cannot enter the UI');

  const compatibility = fixture(() => body(bytes(frame('done', done).trimEnd())));
  await until(() => compatibility.events.length, 'missing compatibility callback for final complete JSON without blank line');
  assert.deepEqual(compatibility.events, [['done', '分片🙂']]);
  console.log('PASS AI stream: byte fragmentation, line endings, terminal boundary, premature EOF, errors and user cancellation');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
