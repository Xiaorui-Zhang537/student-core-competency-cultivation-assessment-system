// 创建接口返回帖子，上传接口返回文件记录；空业务数据不是写入确认。
export const confirmedRecordId = (result: unknown): string | number | undefined => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return
  if ('code' in result && result.code !== 200) return
  const record = 'data' in result ? result.data : result
  if (!record || typeof record !== 'object' || Array.isArray(record) || !('id' in record)) return
  const { id } = record
  if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return id
  if (typeof id === 'string' && /^[1-9]\d*$/.test(id)) return id
}
