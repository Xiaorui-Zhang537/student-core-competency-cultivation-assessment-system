import { createServer, request } from 'node:http'
import { createReadStream, statSync, openSync, closeSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const host = '127.0.0.1'
const origin = 'http://127.0.0.1:5173'
const www = resolve('web')
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp',
  '.json':'application/json', '.woff2':'font/woff2', '.woff':'font/woff', '.mp4':'video/mp4',
  '.wasm':'application/wasm', '.ico':'image/x-icon'
}
let backend, port, ready = false
function handle(req, res) {
  if (req.headers.host !== '127.0.0.1:5173' || (req.headers.origin && req.headers.origin !== origin)) {
    res.writeHead(403).end()
    return
  }
  if (!ready) return res.writeHead(503).end('Starting the local preview...')
  if (req.url.startsWith('/api/')) {
    const upstream = request({ hostname: host, port, method:req.method, path:req.url,
      headers: {...req.headers, host:host+':'+port} }, response => {
        res.writeHead(response.statusCode, response.headers)
        response.on('error', () => res.destroy()).pipe(res)
      })
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
    return
  }
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end()
  let path
  try { path=decodeURIComponent(new URL(req.url,origin).pathname) }
  catch { return res.writeHead(400).end() }
  if(path.includes('\0') || path.split('/').some(v=>v.startsWith('.'))) return res.writeHead(400).end()
  const filename=resolve(www,'.'+(extname(path) ? path : '/index.html'))
  if (!filename.startsWith(www+sep) || !statSync(filename,{throwIfNoEntry:false})?.isFile()) return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type':types[extname(filename)] || 'application/octet-stream','Cache-Control':'no-store'})
  createReadStream(filename).on('error',()=>res.destroy()).pipe(res)
}
const web = createServer(handle)
function listen(server, number) {
  return new Promise((ok,fail) => {
    server.once('error',fail)
    server.listen(number,host,()=>{server.off('error',fail);ok(server.address().port)})
  })
}
let stopping=false
function stop(code=0) {
  if (stopping) return
  stopping=true
  ready=false
  web.close()
  web.closeAllConnections()
  backend?.kill('SIGTERM')
  process.exitCode=code
}
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal,()=>stop())
async function verifyLogin(username) {
  const reply=await fetch('http://'+host+':'+port+'/api/auth/login', {
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username,password:'12345678'}),signal:AbortSignal.timeout(4000)
  })
  const body=await reply.json()
  return body.code===200 && body.data?.user?.username===username && !!body.data?.accessToken
}
async function run() {
  await listen(web,5173)
  const probe=createServer()
  port=await listen(probe,0)
  await new Promise(done=>probe.close(done))
  const env={HOME:process.env.HOME,PATH:process.env.PATH,LANG:'en_US.UTF-8',
    JWT_SECRET:randomBytes(48).toString('hex'), VOLCENGINE_ARK_API_KEY:process.env.VOLCENGINE_ARK_API_KEY||''}
  delete process.env.VOLCENGINE_ARK_API_KEY
  if(!env.VOLCENGINE_ARK_API_KEY) env.VOLCENGINE_ARK_BASE_URL='http://127.0.0.1:1'
  const log=openSync('startup.log','w',0o600)
  backend=spawn('java',['-Dloader.path=h2.jar,compat.jar','-cp','app.jar',
    'org.springframework.boot.loader.launch.PropertiesLauncher','--spring.profiles.active=preview',
    '--server.port='+port,'--server.address='+host],{env,stdio:['ignore',log,log]})
  closeSync(log)
  backend.once('error',()=>stop(1))
  backend.once('exit',()=>{
    if(!stopping){console.error('后端已停止，请查看 build/stucore-preview/startup.log');stop(1)}
  })
  for (let i=0;i<90 && !stopping;i++) {
    await pause(800)
    try {
      if (!await verifyLogin('teacher_java')) throw Error('教师登录未通过')
      if (!await verifyLogin('student_lin')) throw Error('学生登录未通过')
      ready=true
      console.log('登录页  '+origin+'/auth/login')
      console.log('教师 teacher_java   学生 student_lin   管理员 admin   测试密码 12345678')
      console.log('教师登录后打开  '+origin+'/teacher/assignments/1002/submissions/5100/grade')
      console.log('仅使用测试数据。请保留此窗口，按 Ctrl+C 结束。关闭后内存库重置。')
      spawn('/usr/bin/open',[origin+'/auth/login'],{stdio:'ignore'}).on('error',()=>{})
      return
    } catch (e) {
      if (!['ECONNREFUSED','ECONNRESET'].includes(e.cause?.code) && e.name!=='TimeoutError') throw e
    }
  }
  if(!stopping) throw Error('启动超时，请查看 build/stucore-preview/startup.log')
}
run().catch(e=>{console.error(e.code==='EADDRINUSE'?'5173 端口已被占用，请关闭占用该端口的开发服务后再试。':e.message);stop(1)})
