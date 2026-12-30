// A snapshot's rows share two formatters. Don't retain the browser's default
// time zone into later renders (for example after the device changes zone).
let batch: { day?: Intl.DateTimeFormat; minute?: Intl.DateTimeFormat } | undefined

export function formatEnglishBehaviorDate(date: Date, precision: 'day' | 'minute'): string {
  if (!batch) {
    batch = {}
    queueMicrotask(() => { batch = undefined })
  }
  if (precision === 'day') {
    const formatter = batch.day ??= new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit' })
    return formatter.format(date)
  }
  const formatter = batch.minute ??= new Intl.DateTimeFormat('en-US', {
    month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  })
  return formatter.format(date).replace(',', '')
}
