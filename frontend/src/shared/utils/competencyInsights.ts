type Series = { studentScores?: (number | null)[], classAvgScores?: (number | null)[] }
type Profile = Series & {
  dimensions: string[]
  dimensionCodes: string[]
  weights?: Record<string,number>
  seriesA?: Series
  seriesB?: Series
}

// Reuse the exact data shown on the chart, including missing values.
export function competencyInsights(data?: Profile | null) {
  if (!data?.dimensions || !data.dimensionCodes) return []
  const current = data.seriesA ?? data
  const baseline = data.seriesA ? data.seriesB?.studentScores : data.classAvgScores
  return data.dimensions.map((name, i) => {
    const code = data.dimensionCodes[i]
    const scoreA = current.studentScores?.[i] ?? null
    const scoreB = baseline?.[i] ?? null
    const delta = scoreA == null || scoreB == null ? null : Math.round((scoreA - scoreB) * 100) / 100
    return { name, code, scoreA, scoreB, delta, weight: data.weights?.[code] }
  })
}
