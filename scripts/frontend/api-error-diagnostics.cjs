// Compiles the actual interceptor with the installed frontend esbuild. No network calls.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const frontend = path.resolve(process.argv[2] ?? path.join(__dirname, '../../frontend'));
const { buildSync } = require(path.join(frontend, 'node_modules/esbuild'));

const code = buildSync({
  entryPoints: [path.join(frontend, 'src/api/config.ts')],
  bundle: true, format: 'cjs', platform: 'node', write: false,
  define: { 'import.meta.env': '{"DEV":false}' },
  external: ['axios', '@/i18n'],
}).outputFiles[0].text;

async function main() {
  let success;
  let failure;
  const errors = [];
  const removed = [];
  const location = { pathname: '/student/dashboard', href: '/student/dashboard' };
  const axios = {
    create: () => ({ interceptors: {
      request: { use() {} },
      response: { use(ok, fail) { success = ok; failure = fail; } },
    } }),
  };
  vm.runInNewContext(code, {
    module: { exports: {} },
    require(name) {
      if (name === 'axios') return axios;
      if (name === '@/i18n') return { i18n: {} };
      throw new Error('Unexpected module: ' + name);
    },
    console: { error: (...args) => errors.push(args) },
    localStorage: { removeItem: key => removed.push(key) },
    window: { location },
  });

  async function expectFailure(input, code, message, diagnostics = []) {
    errors.length = 0;
    await assert.rejects(() => failure(input), err => err.code === code && err.message === message);
    assert.deepEqual(errors, diagnostics);
  }
  const ordinaryMessage = 'Fixture service temporarily unavailable';
  await expectFailure({ response: { status: 503, data: { message: ordinaryMessage } } },
    503, ordinaryMessage, [['API HTTP error:', 503]]);
  await expectFailure({ response: { status: 502, data: 'Fixture gateway text' } },
    502, 'An error occurred', [['API HTTP error:', 502]]);
  await expectFailure({ config: { suppressLog: true }, response: { status: 400, data: { error: 'Fixture input error' } } },
    400, 'Fixture input error');
  await expectFailure({ response: { config: { suppressLog: true }, status: 404, data: { msg: 'Fixture not found' } } },
    404, 'Fixture not found');
  await expectFailure({ response: { status: 401, data: { message: 'Fixture session ended' } } },
    401, 'Fixture session ended');
  assert.equal(location.href, '/auth/login');
  location.pathname = location.href = '/auth/reset-password';
  await expectFailure({ response: { status: 401, data: null } }, 401, 'An error occurred');
  assert.equal(location.href, '/auth/reset-password');
  assert.deepEqual(removed, ['token', 'token']);
  await expectFailure({ request: {}, code: 'ECONNABORTED', message: 'Fixture response not received' },
    0, 'Request timeout. Please retry.', [['API network error:', 'timeout']]);
  await expectFailure({ request: {}, message: 'Fixture timeout of 900ms exceeded' },
    0, 'Request timeout. Please retry.', [['API network error:', 'timeout']]);
  await expectFailure({ request: {}, message: 'Fixture connection unavailable' },
    0, 'Network error. Please check your connection.', [['API network error:', 'connection']]);
  await expectFailure({ request: {} }, 0, 'Network error. Please check your connection.',
    [['API network error:', 'connection']]);
  await expectFailure({ message: 'Fixture setup error' }, -1, 'Fixture setup error');
  assert.equal(success({ data: { code: 200, data: 'Fixture response' } }), 'Fixture response');
  const bytes = Buffer.from('Fixture file');
  assert.equal(success({ data: bytes }), bytes);
  await assert.rejects(() => success({ data: { code: 422, message: 'Fixture rule', data: null } }),
    err => err.code === 422 && err.message === 'Fixture rule');
  assert.deepEqual(errors, []);
  console.log('PASS API diagnostics: fixed labels only; response contract, silence, redirects and normalized errors unchanged');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
