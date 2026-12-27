type Html2CanvasFn = typeof import('html2canvas').default
type JsPdfCtor = typeof import('jspdf').default

let html2canvasLoader: Html2CanvasFn | null = null
let jsPdfCtor: JsPdfCtor | null = null
let exportLibsPromise: Promise<void> | null = null

async function ensureExportLibs() {
  if (html2canvasLoader && jsPdfCtor) return
  if (!exportLibsPromise) {
    exportLibsPromise = Promise.all([
      import('html2canvas'),
      import('jspdf')
    ])
      .then(([html2canvasMod, jsPdfMod]) => {
        html2canvasLoader = html2canvasMod.default || html2canvasMod
        jsPdfCtor = jsPdfMod.default || jsPdfMod
      })
      .catch((err) => {
        exportLibsPromise = null
        throw err
      })
  }
  await exportLibsPromise
}

export const EXPORT_FALLBACK_STYLE = `
  :root, html[data-theme], body {
    --color-base-100: #ffffff; --color-base-200: #f3f4f6; --color-base-300: #e5e7eb; --color-base-content: #111827;
    --color-primary: #3b82f6; --color-primary-content: #ffffff; --color-secondary: #a78bfa; --color-accent: #22d3ee;
    --color-neutral: #6b7280; --color-info: #60a5fa; --color-success: #10b981; --color-warning: #f59e0b; --color-error: #ef4444;
    --glass-bg-rgb: 255 255 255; --glass-border-color: rgba(0,0,0,0.08);
  }
  .glass-ultraThin, .glass-thin, .glass-regular, .glass-thick, .glass-ultraThick, .glass-interactive::after {
    background: rgba(255,255,255,0.9) !important;
    background-image: none !important;
  }
  /* 关键：防止 color-mix/oklab/oklch 被解析失败，统一文本/边框为可导出颜色 */
  *, *::before, *::after {
    color: #111827 !important;
    border-color: rgba(0,0,0,0.12) !important;
    outline-color: rgba(0,0,0,0.12) !important;
    box-shadow: none !important;
    text-shadow: none !important;
    filter: none !important;
    mix-blend-mode: normal !important;
    background-image: none !important;
  }
`

export const GRADIENTS = {
  overall: 'linear-gradient(90deg, #34d399, #10b981)',
  dimension: 'linear-gradient(90deg, #60a5fa, #3b82f6)',
  templateSky: 'linear-gradient(90deg, #38bdf8, #2563eb)'
} as const

// 固定导出主题：尽量接近“历史页”的清爽风格
export const EXPORT_THEME_CSS = `
  [data-export-root="1"] { font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif !important; color: #111827 !important; background: #fff !important; }
  [data-export-root="1"] h1,[data-export-root="1"] h2,[data-export-root="1"] h3,[data-export-root="1"] h4 { color:#0f172a !important; margin: 0 0 8px 0 !important; font-weight:600 !important; }
  [data-export-root="1"] .export-card { border:1px solid rgba(0,0,0,0.08) !important; border-radius:12px !important; padding:12px !important; background:#fff !important; }
  [data-export-root="1"] .export-muted { color:#6b7280 !important; }
  [data-export-root="1"] .export-badge { display:inline-flex; align-items:center; gap:6px; padding:2px 8px; border-radius:9999px; border:1px solid rgba(0,0,0,0.08); background:#f8fafc; color:#0f172a; font-size:12px; }
  [data-export-root="1"] .export-row { display:flex; align-items:center; gap:12px; }
  [data-export-root="1"] .export-bar { height:8px; width:256px; border-radius:6px; overflow:hidden; border:1px solid rgba(0,0,0,0.12); background:#e5e7eb; }
  [data-export-root="1"] .export-fill.overall { background: linear-gradient(90deg, #34d399, #10b981); height:100%; }
  [data-export-root="1"] .export-fill.dimension { background: linear-gradient(90deg, #60a5fa, #3b82f6); height:100%; }
  /* 兼容历史页与其它页面：凡是进度条容器内的 data-gradient 子元素，都强制着色 */
  [data-export-root="1"] [data-gradient="overall"],
  [data-export-root="1"] .export-bar [data-gradient="overall"],
  [data-export-root="1"] .h-2 [data-gradient="overall"],
  [data-export-root="1"] .h-full[data-gradient="overall"] { background: linear-gradient(90deg, #34d399, #10b981) !important; background-color:#10b981 !important; }
  [data-export-root="1"] [data-gradient="dimension"],
  [data-export-root="1"] .export-bar [data-gradient="dimension"],
  [data-export-root="1"] .h-2 [data-gradient="dimension"],
  [data-export-root="1"] .h-full[data-gradient="dimension"] { background: linear-gradient(90deg, #60a5fa, #3b82f6) !important; background-color:#60a5fa !important; }
`

// html2canvas 1.x does not parse modern computed colors. Resolve just those
// colors to sRGB inside the private render document, never the live report.
function prepareExportClone(doc: Document, root: HTMLElement) {
  const sheet = doc.createElement('style')
  sheet.textContent = EXPORT_FALLBACK_STYLE + EXPORT_THEME_CSS
  doc.head.appendChild(sheet)
  root.setAttribute('data-export-skin', 'history-v1')
  applyExportGradientsInline(root)

  const properties = [
    'background-color', 'color', 'border-top-color', 'border-right-color',
    'border-bottom-color', 'border-left-color', 'text-decoration-color',
    '-webkit-text-stroke-color', 'box-shadow', 'text-shadow', 'fill', 'stroke', 'stop-color'
  ]
  const probe = doc.createElement('canvas')
  probe.width = probe.height = 1
  const ctx = probe.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D is required for report export')
  const cache = new Map<string, string>()
  // Computed styles resolve variables and color-mix to concrete colors;
  // a shadow can contain more than one color and retains its offsets/blur.
  const modernColor = /\b(?:oklab|oklch|lab|lch|color|hwb)\([^()]*\)/gi
  const toRgb = (color: string) => {
    const saved = cache.get(color)
    if (saved) return saved
    ctx.clearRect(0, 0, 1, 1)
    // Invalid assignments silently retain the previous fillStyle. Test both
    // sentinels to distinguish a real match from an unsupported color.
    ctx.fillStyle = '#010203'
    ctx.fillStyle = color
    if (ctx.fillStyle === '#010203') {
      ctx.fillStyle = '#040506'
      ctx.fillStyle = color
      if (ctx.fillStyle === '#040506') throw new Error('Unsupported export color')
    }
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    const rgb = `rgba(${r},${g},${b},${a / 255})`
    cache.set(color, rgb)
    return rgb
  }
  // The library also reads the document and body backgrounds before the root.
  const nodes = [doc.documentElement, doc.body, root, ...root.querySelectorAll<HTMLElement | SVGElement>('*')]
  for (const el of nodes) {
    if (!el.style) continue
    const style = doc.defaultView!.getComputedStyle(el)
    for (const property of properties) {
      const value = style.getPropertyValue(property)
      const compatible = value.replace(modernColor, toRgb)
      if (compatible !== value) el.style.setProperty(property, compatible, 'important')
    }
  }
  // Keep the original progress-fill fallback for unlabelled legacy reports.
  root.querySelectorAll<HTMLElement>('.h-2 > div, .export-bar > div, .h-2 div.h-full').forEach(fill => {
    if (/^\d/.test(fill.style.width)) fill.style.backgroundColor = fill.dataset.gradient === 'overall' ? '#10b981' : '#60a5fa'
  })
}

async function renderExport(node: HTMLElement) {
  await ensureExportLibs()
  const clone: { frame?: Element | null } = {}
  try {
    return await html2canvasLoader!(node, {
      backgroundColor: '#ffffff', scale: 2, useCORS: true, logging: false,
      onclone(doc, clonedRoot) {
        clone.frame = doc.defaultView?.frameElement
        prepareExportClone(doc, clonedRoot)
      }
    })
  } finally {
    // html2canvas normally detaches this iframe on success, but not after
    // parsing/rendering throws. Only remove the frame from this invocation.
    clone.frame?.remove()
  }
}

export async function exportNodeAsPng(node: HTMLElement, fileBase: string) {
  const canvas = await renderExport(node)
  const a = document.createElement('a')
  a.href = canvas.toDataURL('image/png')
  a.download = `${fileBase}.png`
  a.click()
}

async function createExportPdf(node: HTMLElement) {
  const canvas = await renderExport(node)
  const JsPdf = jsPdfCtor!
  const pdf = new JsPdf({
    orientation: canvas.width > canvas.height ? 'landscape' : 'portrait',
    unit: 'px', format: [canvas.width, canvas.height], compress: true
  })
  const page = pdf.internal.pageSize
  const fit = Math.min(page.getWidth() / canvas.width, page.getHeight() / canvas.height)
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, canvas.width * fit, canvas.height * fit, undefined, 'FAST')
  return pdf
}

export async function exportNodeAsPdf(node: HTMLElement, fileBase: string) {
  const pdf = await createExportPdf(node)
  pdf.save(`${fileBase}.pdf`)
}

export async function exportNodeAsPdfBlob(node: HTMLElement): Promise<Blob> {
  return (await createExportPdf(node)).output('blob')
}

export function applyExportGradientsInline(el: HTMLElement) {
  try {
    el.querySelectorAll('[data-gradient="overall"]').forEach((n) => (n as HTMLElement).style.background = GRADIENTS.overall)
    el.querySelectorAll('[data-gradient="dimension"]').forEach((n) => (n as HTMLElement).style.background = GRADIENTS.dimension)
    el.querySelectorAll('[data-gradient="templateSky"]').forEach((n) => (n as HTMLElement).style.background = GRADIENTS.templateSky)
  } catch {}
}
