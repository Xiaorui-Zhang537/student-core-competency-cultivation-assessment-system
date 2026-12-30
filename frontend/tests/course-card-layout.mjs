// Render the actual footer, Button, Badge and production CSS at narrow card widths.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

const dir = mkdtempSync(resolve('.course-card-'))
try {
  const page = readFileSync('src/features/teacher/views/ManageCourseView.vue', 'utf8')
  const begin = page.indexOf('<div data-course-footer')
  const end = page.lastIndexOf('</div>', page.indexOf('</card>', begin))
  if (begin < 0 || end < begin) throw Error('Course card footer missing')
  const footer = page.slice(begin, end)
  const fixture = resolve(dir, 'Fixture.vue')
  writeFileSync(fixture, [
    '<script setup>',
    'import Button from "@/components/ui/Button.vue"',
    'import Badge from "@/components/ui/Badge.vue"',
    'const tags = [["java","spring","backend"],["mysql","sql","data"],["backend".repeat(16)]]',
    'const toTagList = values => values, localizeTag = tag => tag, tagVariant = () => "info"',
    'const t = key => key.endsWith("edit") ? "编辑" : "删除"',
    '</script><template>',
    '<section v-for="w in [184,215,260,300,345,378,420,550]" :style="{width:w+\'px\'}">',
    '<article v-for="course in tags">', footer, '</article></section></template>'
  ].join('\n'))
  const entry = resolve(dir, 'entry.js')
  writeFileSync(entry, [
    'import {createApp} from "vue"; import Fixture from "./Fixture.vue";',
    'createApp(Fixture).mount("#root");',
    'if (!document.styleSheets.length) throw Error("Missing application styles"); const cards = [...document.querySelectorAll("article")];',
    'const failures = cards.filter(card => {',
    '  const buttons = [...card.querySelectorAll("button")];',
    '  return buttons.length !== 2 || card.scrollWidth > card.clientWidth + 1 || buttons.some(button => {',
    '    const label = [...button.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());',
    '    if (!label || button.scrollWidth > button.clientWidth + 1) return true;',
    '    const range = document.createRange(); range.selectNodeContents(label);',
    '    return range.getClientRects().length !== 1;',
    '  });',
    '});',
    'document.body.dataset.result = "checked=" + cards.length + " failed=" + failures.map(c => c.clientWidth).join(",");'
  ].join('\n'))
  const result = await build({
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    configFile: false, plugins: [vue()], resolve: { alias: { '@': resolve('src') } },
    build: { write: false, lib: { entry, name: 'FooterTest', formats: ['iife'] } }
  })
  const js = (Array.isArray(result) ? result[0] : result).output.find(asset => asset.type === 'chunk').code
  const css = readFileSync('dist/index.html', 'utf8').match(/href="(\/assets\/index-[^"]+\.css)"/)?.[1]
  if (!css) throw Error('Run the production build first')
  const html = resolve(dir, 'layout.html')
  writeFileSync(html, '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="../dist' + css +
    '"><body data-theme="retro"><div id="root"></div><script>' +
    'window.onerror = message => { document.body.dataset.result = message };' + js + '</script></body>')
  const dom = execFileSync(process.env.CHROME_BIN || 'google-chrome',
    ['--headless', '--disable-gpu', '--user-data-dir=' + resolve(dir, 'profile'), '--dump-dom', pathToFileURL(html).href],
    { encoding: 'utf8', timeout: 45000 })
  const outcome = dom.match(/data-result="([^"]*)"/)?.[1]
  if (outcome !== 'checked=24 failed=') throw Error('Course footer layout failed: ' + outcome)
  console.log('PASS 24 course footer layouts')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
