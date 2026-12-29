import type { CourseStudentOption } from '@/types/teacher'

type TranslateFn = (key: string) => string

export const formatRadarArea = (score?: number | null): string =>
  score == null || !Number.isFinite(score) ? '—' : score.toFixed(1)

export const getRadarBadgeVariant = (coverage?: number): 'success' | 'info' =>
  coverage === 100 ? 'success' : 'info'

export const formatRadarBadgeLabel = (t: TranslateFn, coverage?: number): string =>
  t('teacher.analytics.tables.weightCoverage') + ' ' + (coverage == null ? '—' : coverage + '%')

export const formatDimensionLabel = (t: TranslateFn, code: string): string => {
  const label = t(`shared.radarLegend.dimensions.${code}.title`)
  return label || code
}

export const formatRadarValue = (value: unknown): string => {
  if (value == null || !Number.isFinite(Number(value))) return '--'
  return Number(value).toFixed(1)
}

// The first (clear) option uses the null model value supported by GlassPopoverSelect.
export const buildRadarStudentOptions = (students: readonly CourseStudentOption[], placeholder: string) => [
  { label: placeholder, value: null as any },
  ...students.map(({ studentId, studentName }) => ({ label: studentName, value: String(studentId) })),
]
