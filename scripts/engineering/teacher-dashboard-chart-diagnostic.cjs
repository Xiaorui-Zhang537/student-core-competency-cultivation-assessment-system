// Exact production bundles over synthetic loopback interception; no app server, real users or API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39732';
const teacher = { id: '9', username: 'FixtureTeacher', role: 'TEACHER' };
const courses = ['Course A', 'Course Same', 'Course Changed', 'Course Empty', 'Course Slow'].map((title, index) => ({
  id: index + 70, title, teacherId: 9
}));
const categories = ['A', null];
const dists = [[8, 2], [8, 2], [5, 6], [], [40, 60]].map(values => values.map((count, i) => ({
  ...(categories[i] === null ? {} : { gradeLevel: categories[i] }), count
})));
const averages = [81.1, 82.2, 83.3, 84.4, 85.5];
const wrap = (route, data) => route.fulfill({ status: 200, json: { code: 200, data } });
function gate() {
  let release;
  return { wait: new Promise(resolve => { release = resolve; }), release };
}
const start = gate(), late = gate();
const calls = [];
let initial = true;
async function mock(route) {
  const req = route.request(), { origin: host, pathname } = new URL(req.url());
  if (host !== origin) return route.abort();
  if (!pathname.startsWith('/api/')) {
    const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
    if (!file.startsWith(dist + path.sep)) return route.abort();
    return route.fulfill({ path: file }).catch(() => route.abort());
  }
  if (pathname === '/api/users/profile') return wrap(route, teacher);
  if (pathname === '/api/courses') return wrap(route, { items: courses, page: 1, size: 100, total: courses.length, totalPages: 1 });
  const match = pathname.match(/^\/api\/teachers\/analytics\/(course|class-performance)\/(7[0-4])$/);
  if (match) {
    const [, kind, id] = match;
    const index = Number(id) - 70;
    calls.push([kind, id]);
    if (initial) await start.wait;
    if (index === 4 && kind === 'class-performance') await late.wait;
    return wrap(route, kind === 'course' ? {
      courseId: Number(id), totalStudents: 10, completionRate: 50, averageScore: averages[index], totalAssignments: 5
    } : { courseId: Number(id), gradeDistribution: dists[index] });
  }
  return wrap(route, /unread.*count/i.test(pathname) ? 0 : []);
}

async function main() {
  const helper = fs.readdirSync(path.join(dist, 'assets')).find(name => /^echartsHelpers-.*\.js$/.test(name));
  assert.ok(helper, 'distribution helper chunk exists');
  const executable = process.env.CHROMIUM_EXECUTABLE;
  const binary = !executable && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(executable ? { executablePath: executable, headless: true } :
    { args: binary.args, executablePath: await binary.executablePath(), headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(24000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', mock);
    await page.addInitScript(() => {
      localStorage.setItem('locale', 'zh-CN');
      localStorage.setItem('token', 'fixture-token');
    });
    const requestIs = (kind, id) => request => new URL(request.url()).pathname === '/api/teachers/analytics/' + kind + '/' + id;
    const first = page.waitForRequest(requestIs('class-performance', 70));
    await page.goto(origin + '/teacher/dashboard', { waitUntil: 'domcontentloaded' });
    await first;
    await page.evaluate(async url => {
      const imports = await import(url);
      const getChart = Object.values(imports).find(fn => typeof fn === 'function' && fn.toString().includes('getInstanceByDom'));
      if (!getChart) throw new Error('Chart helper export absent');
      const el = document.createElement('div');
      el.style.width = el.style.height = '120px';
      document.body.append(el);
      const chart = getChart(el);
      const prototype = Object.getPrototypeOf(chart);
      chart.dispose();
      el.remove();
      const charts = new Set(), full = [];
      const { setOption } = prototype;
      prototype.setOption = function (options, ...tail) {
        const host = this.getDom();
        if (host?.classList.contains('h-[32rem]')) charts.add(this);
        if (options.tooltip?.className?.includes('teacher-dashboard-distribution-tooltip')) {
          full.push({
            labels: [...options.xAxis.data],
            counts: options.series[0].data.map(entry => entry.value),
            name: options.series[0].name,
            axis: options.xAxis.axisLabel.color,
            colors: options.series[0].data.map(entry => entry.itemStyle.color),
            tooltip: options.tooltip.formatter({ name: 'A', value: options.series[0].data[0].value }),
          });
        }
        return setOption.call(this, options, ...tail);
      };
      const live = () => Array.from(charts).filter(c => !c.isDisposed());
      window.fixtureChart = {
        peek: () => full.length,
        drain: () => full.splice(0),
        inspect: () => {
          const instances = live();
          const current = instances.find(c => c.getDom()?.isConnected);
          return {
            active: instances.length,
            detached: instances.filter(c => !c.getDom()?.isConnected).length,
            series: current?.getOption()?.series?.map(s => s.data?.map(d => d.value)) ?? [],
            width: current?.getWidth() ?? 0,
            domWidth: current?.getDom()?.clientWidth ?? 0,
          };
        },
      };
    }, origin + '/assets/' + helper);
    initial = false;
    start.release();
    async function settle() {
      await page.evaluate(() => new Promise(resolve => {
        const fallback = setTimeout(resolve, 750);
        requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(fallback); resolve(); }));
      }));
    }
    const selectedCourse = title => page.locator('.ui-pill--select').filter({ hasText: new RegExp('^' + title + '$') }).first();
    const choose = async (from, to) => {
      await selectedCourse(from).click();
      await page.locator('.ui-popover-menu').getByRole('button', { name: to, exact: true }).click();
    };
    const inspect = () => page.evaluate(() => window.fixtureChart.inspect());
    const heading = page.getByRole('heading', { name: /班级成绩分布|Class Score Distribution/ });
    async function current(label, values, average, { english = false, expected, requestCount = 2 } = {}) {
      await heading.waitFor();
      await page.getByText(String(average), { exact: true }).first().waitFor();
      if (values.length) await page.waitForFunction(() => window.fixtureChart.peek() > 0);
      await settle();
      const render = await page.evaluate(() => window.fixtureChart.drain());
      const view = await inspect();
      console.log(label, JSON.stringify({ full: render.length, ...view, calls: [...calls] }));
      assert.equal(render.length, expected ?? (values.length ? (before ? 3 : 1) : 0), label);
      if (!before) assert.deepEqual([view.active, view.detached], [1, 0], label);
      assert.deepEqual(view.series, values.length ? [values] : [], label);
      assert.ok(view.width > 0 && Math.abs(view.width - view.domWidth) <= 1, label + ' width');
      assert.equal(calls.splice(0).length, requestCount, label + ' API parity');
      assert.deepEqual(errors, []);
      for (const option of render) {
        assert.deepEqual(option.labels, ['A', english ? 'Unknown' : '未知']);
        assert.deepEqual(option.counts, values);
        assert.equal(option.name, english ? 'Students' : '学生人数');
        assert.equal(option.tooltip, 'A<br/>' + option.name + ': ' + values[0]);
      }
      return render[0];
    }
    await current('initial', [8, 2], 81.1);
    await choose('Course A', 'Course Same');
    const same = await current('same data new course', [8, 2], 82.2);
    await choose('Course Same', 'Course Changed');
    await current('different data', [5, 6], 83.3);
    await choose('Course Changed', 'Course Empty');
    await current('no grades', [], 84.4);
    const slowReq = page.waitForRequest(requestIs('class-performance', 74));
    await choose('Course Empty', 'Course Slow');
    await slowReq;
    await heading.waitFor({ state: 'hidden' });
    if (!before) assert.deepEqual([(await inspect()).active, (await inspect()).detached], [0, 0]);
    await choose('Course Slow', 'Course Same');
    await current('fast course after slow request', [8, 2], 82.2, { requestCount: 4 });
    const oldResponse = page.waitForResponse(response => requestIs('class-performance', 74)(response.request()));
    late.release();
    await oldResponse;
    await settle();
    assert.deepEqual((await inspect()).series, [[8, 2]]);
    assert.deepEqual(await page.evaluate(() => window.fixtureChart.drain()), []);
    await page.getByRole('button', { name: '切换主题', exact: true }).first().click();
    const changedTheme = await current('theme', [8, 2], 82.2, { expected: 1, requestCount: 0 });
    assert.notDeepEqual([changedTheme.axis, changedTheme.colors], [same.axis, same.colors]);
    await page.getByTitle('语言', { exact: true }).first().click();
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.getByRole('heading', { name: 'Class Score Distribution' }).waitFor();
    await current('locale', [8, 2], 82.2, { expected: 1, requestCount: 0, english: true });
    const wide = (await inspect()).width;
    await page.setViewportSize({ width: 1000, height: 1050 });
    await page.waitForFunction(width => {
      const { width: resized, domWidth } = window.fixtureChart.inspect();
      return resized > 0 && resized < width && Math.abs(resized - domWidth) <= 1;
    }, wide);
    assert.deepEqual(await page.evaluate(() => window.fixtureChart.drain()), []);
    await page.getByRole('button', { name: 'Grade Assignments', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/teacher/assignments');
    await heading.waitFor({ state: 'hidden' });
    const away = await inspect();
    console.log('navigated away', JSON.stringify(away));
    if (!before) assert.deepEqual([away.active, away.detached], [0, 0]);
    else assert.ok(away.detached > 0, 'baseline did not retain a detached chart');
    await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click();
    await page.waitForURL(origin + '/teacher/dashboard');
    await current('route return', [8, 2], 81.1, { english: true });
    console.log('PASS teacher dashboard chart lifecycle');
  } finally {
    start.release();
    late.release();
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
