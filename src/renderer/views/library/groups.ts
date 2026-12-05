import type { LibraryRecording } from '../../../shared/ipc/library'

// The date groups of the library list (journey screen 19): Today, This week (the six days before
// today), Earlier. Local time; the list arrives newest first and keeps its order inside a group.

export type LibraryGroup = 'today' | 'week' | 'earlier'

export function groupOf(createdAt: number, now: number): LibraryGroup {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const today = start.getTime()
  if (createdAt >= today) return 'today'
  start.setDate(start.getDate() - 6)
  return createdAt >= start.getTime() ? 'week' : 'earlier'
}

export interface GroupedRecordings {
  readonly group: LibraryGroup
  readonly items: readonly LibraryRecording[]
}

export function groupRecordings(
  items: readonly LibraryRecording[],
  now: number = Date.now(),
): GroupedRecordings[] {
  const order: LibraryGroup[] = ['today', 'week', 'earlier']
  const buckets = new Map<LibraryGroup, LibraryRecording[]>()
  for (const item of items) {
    const group = groupOf(item.createdAt, now)
    const bucket = buckets.get(group) ?? []
    bucket.push(item)
    buckets.set(group, bucket)
  }
  return order.flatMap((group) => {
    const bucket = buckets.get(group)
    return bucket ? [{ group, items: bucket }] : []
  })
}
