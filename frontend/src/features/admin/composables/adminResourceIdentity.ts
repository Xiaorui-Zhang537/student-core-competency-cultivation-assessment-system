// Long identifiers may arrive as a JSON string or a safe integer; compare the
// decimal identity without rounding and without treating invalid input as a match.
export function sameAdminResourceId(value: unknown, requested: string): boolean {
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) return false
  return /^\d+$/.test(String(value)) && /^\d+$/.test(requested)
    && String(value).replace(/^0+(?=\d)/, '') === requested.replace(/^0+(?=\d)/, '')
}
