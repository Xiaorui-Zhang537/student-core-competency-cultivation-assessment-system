// Opt-in, paired compiled-page diagnostic; all browser traffic is intercepted locally.
// node student-assignment-initial-load.cjs <dist> before|after
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, mode] = process.argv.slice(2)
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg)
assert(fs.existsSync(path.join(dist, 'index.html')))
const origin = 'http://127.0.0.1:39827'
const after = mode === 'after'
const gate = () => {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}
async function run() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? { executablePath:exe, headless:true } : { executablePath:await bin.executablePath(), args:bin.args, headless:true })
  try {
    const cases = ['slow-options','options-503','course-link','search','search-race','list-retry','options-first','options-empty','leave']
    const selected = process.argv[4]
    assert(!selected || cases.includes(selected),'unknown case')
    for (const kind of selected ? [selected] : cases) {
      const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'})
      page.setDefaultTimeout(10000)
      const root = page.locator('main.flex-1'), options = gate(), list = gate()
      const calls = [], courses = [], badges = [], errors = []
      page.on('pageerror', e => errors.push(String(e)))
      await page.addInitScript(host => {
        if (location.origin !== host) return
        localStorage.setItem('locale','zh-CN'); localStorage.setItem('token','fixture-only')
        window.EventSource = class { addEventListener() {} close() {} }
      }, origin)
      await page.routeWebSocket('**/*', w => w.close())
      await page.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url()), p = url.pathname
        if (url.origin !== origin) return route.abort()
        if (req.method() !== 'GET') { errors.push(req.method() + ' ' + p); return route.abort() }
        if (!p.startsWith('/api/')) {
          const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
          return file.startsWith(dist + path.sep) && fs.existsSync(file) ? route.fulfill({path:file}) : route.abort()
        }
        const ok = data => route.fulfill({json:{code:200, data}})
        const fail = () => route.fulfill({status:503, json:{message:'fixture unavailable'}})
        if (p === '/api/users/profile') return ok({id:'12',username:'FixtureStudent',role:'STUDENT'})
        if (p === '/api/students/my-courses/paged' && url.searchParams.get('size')==='200') {
          courses.push(Object.fromEntries(url.searchParams))
          await options.promise
          if (kind === 'options-503') return fail()
          if (kind === 'options-empty') return ok({items:[],total:0})
          return ok({items:[{id:101,title:'Class 101'}], total:1})
        }
        if (p === '/api/students/assignments') {
          const q = Object.fromEntries(url.searchParams)
          calls.push(q)
          if (kind === 'list-retry' && calls.length === 1) return fail()
          if (kind === 'options-first' || kind === 'leave' || (kind==='search-race' && !q.q)) await list.promise
          const id = q.q ? 22 : 11
          return ok({items:[{id,title:'Exercise '+id,status:'published',dueDate:'2099-01-01T12:00:00'}],total:1,totalPages:1})
        }
        const m = p.match(/^\/api\/assignments\/(\d+)\/submission$/)
        if (m) { badges.push(Number(m[1])); return ok(null) }
        return ok(/unread.*count/i.test(p) ? 0 : [])
      })
      const until = async (f,label) => {
        for (let i=0;i<150;i++) { if(f()) return; await page.waitForTimeout(50) }
        throw Error('did not observe '+label)
      }
      const visible = title => root.getByText(title,{exact:true}).first().waitFor()
      const optionsResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/students/my-courses/paged' && new URL(r.url()).searchParams.get('size')==='200')
      const openOptions = async () => {
        options.release()
        await (await optionsResponse).finished()
        if (kind === 'course-link') await visible('Class 101')
      }
      try {
        await page.goto(origin + '/student/assignments' + (kind === 'course-link' ? '?courseId=101' : ''), {waitUntil:'domcontentloaded'})
        await until(() => courses.length === 1, 'held course filter options')
        const args = {page:'1',size:'10',includeHistory:'true',onlyPending:'false',excludeCourseBound:'true'}
        if (kind === 'course-link') args.courseId='101'
        if (kind === 'leave') {
          if(after) { await until(() => calls.length===1,'initial list'); await root.locator('[role=status] .loading-spinner').waitFor() }
          else await root.locator('[role=status] h3').waitFor()
          await page.getByRole('button',{name:'我的课程',exact:true}).click()
          await page.waitForURL(origin+'/student/courses')
          const response=after ? page.waitForResponse(r=>new URL(r.url()).pathname === '/api/students/assignments') : null
          await openOptions(); list.release()
          if(response) await (await response).finished()
          await root.getByText('我的课程',{exact:true}).first().waitFor()
          assert.equal(calls.length,after?1:0)
          assert.deepEqual(badges,[]); assert.deepEqual(errors,[])
          console.log('PASS',mode,kind,'lists='+calls.length,'badgeIds=0')
          continue
        } else if (kind === 'options-first') {
          await openOptions()
          await until(() => calls.length===1,'held list'); await root.locator('[role=status] .loading-spinner').waitFor()
          assert.equal(await root.locator('[role=status] h3').count(),0)
          list.release()
        } else {
          if (!after && kind !== 'course-link') {
            await root.locator('[role=status] h3').waitFor() // baseline incorrectly reports empty
            assert.deepEqual(calls,[])
          } else if (kind === 'list-retry') {
            await root.getByRole('alert').waitFor()
            await root.getByRole('alert').getByRole('button').click()
            await visible('Exercise 11')
          } else if (kind==='search-race') {
            await until(()=>calls.length===1,'first list in flight')
            await root.locator('[role=status] .loading-spinner').waitFor()
          } else await visible('Exercise 11')
          if (kind === 'search' || kind === 'search-race') {
            await root.locator('input.search-field').fill('Fresh')
            await visible('Exercise 22')
            if (kind==='search-race') {
              const previous = after ? page.waitForResponse(r => new URL(r.url()).pathname==='/api/students/assignments' && !new URL(r.url()).searchParams.has('q')) : null
              list.release()
              if (previous) await (await previous).finished()
            }
          }
          await openOptions()
        }
        if (!after && kind === 'list-retry') {
          await root.getByRole('alert').waitFor()
          await root.getByRole('alert').getByRole('button').click()
        }
        await visible('Exercise ' + (kind.startsWith('search')?22:11))
        await visible('共 1 条')
        await root.locator('[role=status] .loading-spinner').waitFor({state:'hidden'})
        // Check selected course options after list success or fallback on course failure.
        const selector = root.locator('.w-56 button').first()
        await selector.click()
        const menu=page.locator('.ui-popover-menu')
        await menu.waitFor()
        if (kind==='options-503' || kind==='options-empty') assert.equal(await menu.getByText('Class 101',{exact:true}).count(),0)
        else await menu.getByText('Class 101',{exact:true}).waitFor()
        const expectedCalls = kind === 'list-retry' ? [args,args] : kind.startsWith('search') ? [...(after ? [args] : []), {...args,q:'Fresh'}] : [args]
        assert.deepEqual(calls,expectedCalls)
        assert.deepEqual(courses,[{page:'1',size:'200'}])
        assert.deepEqual(badges,kind.startsWith('search') ? (after && kind==='search'?[11,22]:[22]):[11])
        assert.deepEqual(errors,[])
        console.log('PASS', mode, kind, 'lists='+calls.length, 'badgeIds='+badges, 'options='+courses.length)
      } finally {
        options.release(); list.release()
        await page.close()
      }
    }
  } finally { await browser.close() }
}
run().catch(e=>{ console.error(e); process.exitCode=1 })
