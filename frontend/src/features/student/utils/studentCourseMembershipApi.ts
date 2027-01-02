import { api } from '@/api/config'
import { courseApi } from '@/api/course.api'

// A null or explicit success envelope is the existing void membership receipt.
async function confirmMembership(request: Promise<unknown>): Promise<void> {
  const result = await request
  if (result === null) return
  if (typeof result === 'object' && !Array.isArray(result)) {
    if ('code' in result && result.code === 200) return
    if ('message' in result && typeof result.message === 'string') throw new Error(result.message)
  }
  throw new Error()
}

// The API route scopes this read to the signed-in student. Missing data is unknown, not nonmembership.
export const studentCourseMembershipApi = {
  async status(courseId: string): Promise<boolean> {
    const status = await api.get<unknown>(`/courses/${encodeURIComponent(courseId)}/enrollment-status`)
    if (typeof status !== 'boolean') throw new Error('No enrollment status')
    return status
  },
  enroll(courseId: string, key?: string) {
    return confirmMembership(courseApi.enrollInCourse(courseId, key))
  },
  unenroll(courseId: string) {
    return confirmMembership(courseApi.unenrollFromCourse(courseId))
  },
}
