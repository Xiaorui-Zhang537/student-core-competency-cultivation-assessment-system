const assert = require('node:assert/strict')
const {inflateSync} = require('node:zlib')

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

module.exports = { inspectPdf }
