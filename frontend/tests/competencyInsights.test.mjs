import test from 'node:test'
import assert from 'node:assert/strict'
import { competencyInsights } from '../src/shared/utils/competencyInsights.ts'

const data = {
  dimensions: ['学习能力', 'AI 素养'],
  dimensionCodes: ['LEARNING_ABILITY', 'AI_LITERACY'],
  studentScores: [0, null], classAvgScores: [72.1, 84], academicGrade: 99
}

test('single period compares with the class, preserving zero and missing evidence', () => {
  const [ability, literacy] = competencyInsights(data)
  assert.equal(ability.delta, -72.1)
  assert.equal(literacy.scoreA, null)
  assert.equal(literacy.delta, null)
  assert.equal(literacy.scoreB, 84)
  assert.deepEqual(competencyInsights(null), [])
})

test('comparison uses student B only, even when a class average exists', () => {
  const [ability, literacy] = competencyInsights({ ...data, seriesA: data, seriesB: { studentScores: [0, 90] } })
  assert.equal(ability.delta, 0)
  assert.equal(literacy.scoreB, 90)
  assert.equal(competencyInsights({ ...data, seriesA: data })[0].scoreB, null)
})
