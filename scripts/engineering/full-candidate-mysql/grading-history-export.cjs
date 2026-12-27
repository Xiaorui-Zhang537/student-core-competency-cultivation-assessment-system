// Synthetic, GET-only teacher route. Inspect the actual downloaded report, not just the suffix.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const {inflateSync} = require('node:zlib')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const origin = 'http://127.0.0.1:39702'
const feedback = 'Synthetic report feedback'
const probeError = 'Synthetic report raster failure'

function inspectPdf(bytes, landscape) {
  const text = bytes.toString('latin1')
  assert.ok(text.startsWith('%PDF-'))
  assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 1)
  const [, x, y] = text.match(/\/MediaBox\s*\[\s*0(?:\.0*)?\s+0(?:\.0*)?\s+([\d.]+)\s+([\d.]+)\s*\]/) || []
  const width = Number(x), height = Number(y)
  assert.ok(width > 0 && height > 0)
  assert.equal(width > height, landscape)
  // The jsPDF page's compressed drawing stream must paint a non-empty
  // embedded PNG within the page; portrait MediaBox + landscape image fails.
  const ref = text.match(/\/Contents\s+(\d+)\s+0\s+R/)[1]
  const stream = text.match(new RegExp('(?:^|\\n)' + ref + ' 0 obj\\s*<<([^>]+)>>\\s*stream\\r?\\n'))
  assert.ok(stream)
  const start = stream.index + stream[0].length
  const length = Number(stream[1].match(/\/Length\s+(\d+)/)[1])
  const data = bytes.subarray(start, start + length)
  const ops = (stream[1].includes('FlateDecode') ? inflateSync(data) : data).toString('latin1')
  const image = ops.match(/([\d.]+) 0 0 ([\d.]+) (-?[\d.]+) (-?[\d.]+) cm\s*\/I\d+ Do/)
  assert.ok(image, 'missing image drawing command')
  const [, w, h, left, bottom] = image.map(Number)
  assert.ok(w > 0 && h > 0 && left >= -0.01 && bottom >= -0.01)
  assert.ok(left + w <= width + 0.01 && bottom + h <= height + 0.01, 'cropped PDF image')
  assert.ok(w * h / (width * height) > 0.98, 'report does not fill the expected one-page PDF')
  assert.match(text,/\/Subtype \/Image/)
  return [width,height]
}

async function inspectPng(page, bytes, landscape) {
  const result = await page.evaluate(async b64 => {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([data], {type:'image/png'}))
    const c = document.createElement('canvas')
    c.width = image.width; c.height = image.height
    const ctx = c.getContext('2d')
    ctx.drawImage(image,0,0)
    const pixels = ctx.getImageData(0,0,c.width,c.height).data
    let ink = 0, paper = 0, green = 0
    for (let i=0; i<pixels.length; i+=4) {
      const r=pixels[i], g=pixels[i+1], b=pixels[i+2]
      if (pixels[i+3] <= 230) continue
      if (Math.max(r,g,b) < 155) ink++
      if (Math.min(r,g,b) > 220) paper++
      if (g > r+50 && g > b+8) green++
    }
    image.close()
    return [c.width,c.height,ink,paper,green]
  },bytes.toString('base64'))
  assert.ok(result[0]>100 && result[1]>100 && result[2]>100,'blank or invalid report')
  assert.ok(result[3]>1000 && result[4]>500,'missing report background or overall-score bar')
  assert.equal(result[0] > result[1], landscape)
  return result
}

async function scenario(browser, dark) {
  const page = await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  page.setDefaultTimeout(20000)
  try {
    const errors=[], writes=[]
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(({dark})=>{
      localStorage.setItem('token','synthetic'); localStorage.setItem('locale','zh-CN')
      localStorage.setItem('themeName', dark?'dracula':'retro')
      window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){}}
    },{dark})
    await page.emulateMedia({reducedMotion:'reduce',colorScheme:dark?'dark':'light'})
    await page.routeWebSocket('**/*', s=>s.close())
    await page.route('**/*', async r=>{
      const u=new URL(r.request().url()), p=u.pathname
      if (u.origin!==origin) return r.abort()
      if (!p.startsWith('/api/')) return r.fulfill({path:path.join(dist,path.extname(p)?p:'index.html')}).catch(()=>r.abort())
      if (r.request().method()!=='GET') { writes.push(p); return r.abort() }
      const ok=data=>r.fulfill({json:{code:200,data}})
      if (p==='/api/users/profile') return ok({id:12,role:'TEACHER',username:'Fixture'})
      const row={id:32,fileName:'report-fixture',finalScore:3.25}
      if (p==='/api/ai/grade/history') return ok({total:1,items:[row]})
      if (p==='/api/ai/grade/history/32') return ok({...row,rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:dark?Array(24).fill(feedback).join('\n'):feedback}})})
      if (/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(p))return ok({items:[],total:0})
      return ok(/unread.*count/.test(p)?0:[])
    })
    await page.goto(origin+'/teacher/ai-grading/history')
    await page.locator('tbody tr').first().getByRole('button').first().click()
    const root=page.locator('[data-export-root="1"]')
    await root.getByText(new RegExp(feedback)).waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'),dark?'dracula':'retro')
    // A different owner may have an active render. Never remove that iframe.
    await page.evaluate(()=>{
      const frame=document.createElement('iframe');frame.className='html2canvas-container';
      frame.id='other-export';frame.hidden=true;document.body.append(frame)
    })
    const snapshot = async()=>root.evaluate(n=>n.outerHTML)
    const original=await snapshot()
    const click=ext=>page.getByRole('button',{name:new RegExp(ext,'i')}).click()
    const get=async(ext)=>{
      const [d]=await Promise.all([page.waitForEvent('download',{timeout:30000}),click(ext)])
      assert.equal(d.suggestedFilename(),'report-fixture.'+ext)
      return fs.readFile(await d.path())
    }
    const clean=async()=>{
      assert.deepEqual(await page.locator('iframe.html2canvas-container').evaluateAll(frames=>frames.map(f=>f.id)),['other-export'])
      assert.equal(await root.count(),1)
      assert.equal(await snapshot(),original)
    }
    if (!dark) {
      // Fail a single text paint in the renderer, *after* its private clone is created.
      await page.evaluate(msg=>{
        const p=CanvasRenderingContext2D.prototype, saved=p.fillText
        p.fillText=function(...args){p.fillText=saved;throw new Error(msg)}
      },probeError)
      const error=page.waitForEvent('console',{predicate:c=>c.type()==='error' && c.text().includes(probeError),timeout:10000})
      await click('pdf'); await error; await clean()
    }
    const png=await inspectPng(page,await get('png'),!dark); await clean()
    const pdf=inspectPdf(await get('pdf'),!dark); await clean()
    const [d]=await Promise.all([page.waitForEvent('download'),page.locator('button').filter({hasText:/导出文本|导出 TXT|导出为文本/i}).last().click()])
    assert.equal(d.suggestedFilename(),'report-fixture.txt')
    assert.match(await fs.readFile(await d.path(),'utf8'),/总体评分: 3.25\/5/)
    assert.deepEqual(writes,[])
    assert.deepEqual(errors,[])
    console.log('PASS actual teacher history '+(dark?'tall':'wide')+' export',JSON.stringify({png,pdf,expectedInjectedFailure:!dark}))
  } finally { await page.close() }
}

;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox'],headless:true})
  try { await scenario(browser,false); await scenario(browser,true) } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
