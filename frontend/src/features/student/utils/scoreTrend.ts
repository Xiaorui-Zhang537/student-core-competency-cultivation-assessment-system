type GradeTime = string | number | null
type GradeKey = string | number | null

interface TrendGrade {
  assignmentId?: GradeKey
  assignment?: { id?: GradeKey } | null
  submissionId?: GradeKey
  isPublished?: boolean
  status?: string
  gradedAt?: GradeTime
  updatedAt?: GradeTime
  updated_at?: GradeTime
  createdAt?: GradeTime
  score?: string | number | null
  percentage?: string | number | null
}

/** 每个作业保留最新成绩，再按图表日期排序。创建时间只用于判定最新，不显示在横轴上。 */
export function projectScoreTrend(grades: readonly (TrendGrade | null | undefined)[] | null | undefined) {
  const latest = new Map<string, { grade: TrendGrade; rankedAt: number; chartTime: number; date: GradeTime | undefined }>()
  for (const grade of grades || []) {
    if (!grade || !(grade.isPublished === true || grade.status === 'published' || grade.gradedAt)) continue
    const id = String(grade.assignmentId || grade.assignment?.id || grade.submissionId || '')
    if (!id) continue
    const date = grade.gradedAt || grade.updatedAt || grade.updated_at
    const rankedAt = new Date(date || grade.createdAt || 0).getTime()
    const previous = latest.get(id)
    if (!previous || rankedAt >= previous.rankedAt) {
      latest.set(id, { grade, rankedAt, chartTime: date ? rankedAt : 0, date })
    }
  }
  return Array.from(latest.values())
    .sort((a, b) => a.chartTime - b.chartTime)
    .map(({ grade, date }) => ({ x: String(date || '').slice(0, 10), y: Number(grade.score ?? grade.percentage ?? 0) || 0 }))
}
