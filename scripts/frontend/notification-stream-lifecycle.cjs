// Run after installing frontend dependencies; compiles the actual composable with Vite's esbuild.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const frontend = path.resolve(__dirname, '../../frontend');
const { buildSync } = require(path.join(frontend, 'node_modules/esbuild'));
const vue = require(path.join(frontend, 'node_modules/vue'));

const code = buildSync({
  entryPoints: [path.join(frontend, 'src/composables/useNotificationStream.ts')],
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['vue', '@/*'],
}).outputFiles[0].text;

function setup() {
  const timers = new Map();
  const links = [];
  let nextTimer = 0;
  let statsRefreshes = 0;
  const module = { exports: {} };
  class FakeEventSource {
    constructor() {
      this.closed = false;
      this.listeners = new Map();
      links.push(this);
    }
    get [Symbol.toStringTag]() { return 'EventSource'; }
    addEventListener(event, listener) { this.listeners.set(event, listener); }
    close() { this.closed = true; }
    async emit(event, data) { await this.listeners.get(event)?.({ data }); }
    fail() { this.onerror?.(); }
  }
  vm.runInNewContext(code, {
    module,
    require(name) {
      if (name === 'vue') return vue;
      if (name === '@/api/config') return { baseURL: '/api' };
      if (name === '@/stores/notifications') return { useNotificationsStore: () => ({
        refreshStatsFromSse: async () => { statsRefreshes += 1; },
      }) };
      if (name === '@/stores/ui') return { useUIStore: () => ({}) };
      throw new Error('unexpected fixture import: ' + name);
    },
    EventSource: FakeEventSource,
    localStorage: { getItem: () => 'fixture-session-only' },
    setTimeout(fn, ms) {
      assert.equal(ms, 3000);
      const id = ++nextTimer;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  return {
    links, timers,
    stream: module.exports.createNotificationStream(),
    stats: () => statsRefreshes,
    advance() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
  };
}

async function main() {
  const live = setup();
  live.stream.connect();
  live.stream.connect();
  assert.equal(live.links.length, 1);
  await live.links[0].emit('connected');
  assert.equal(live.stream.connected.value, true);
  live.links[0].fail();
  assert.equal(live.stream.connected.value, false);
  assert.equal(live.links[0].closed, true);
  assert.equal(live.timers.size, 1);
  live.advance();
  assert.equal(live.links.length, 2);
  await live.links[1].emit('connected');
  assert.equal(live.stream.connected.value, true);
  assert.equal(live.stats(), 2);

  const cancelled = setup();
  cancelled.stream.connect();
  cancelled.links[0].fail();
  cancelled.stream.disconnect();
  cancelled.advance();
  assert.equal(cancelled.links.length, 1, 'explicit disconnect must cancel the pending reconnect');

  live.links[0].fail();
  assert.equal(live.links[1].closed, false, 'a late error must not close the replacement stream');
  assert.equal(live.timers.size, 0);
  live.stream.disconnect();
  await live.links[1].emit('connected');
  assert.equal(live.stream.connected.value, false, 'a closed stream must not mark the layout connected');
  assert.equal(live.stats(), 2);
  console.log('PASS notification lifecycle: transient retry, explicit disconnect, stale events');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
