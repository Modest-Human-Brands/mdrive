import { useStorage } from 'nitro/storage'

const locks = new Map<string, Promise<unknown>>()

/**
 * Hands out `count` consecutive numbers for `key`, starting after the larger of `floor` (what Notion shows now)
 * and the last number handed out before. Reservations are remembered, so uploads started before Notion or the
 * cache knows about the earlier ones still get fresh numbers. Calls for one key run one at a time.
 * Returns the first reserved number.
 */
export default function reserveIndex(key: string, floor: number, count = 1): Promise<number> {
  const run = async () => {
    const storage = useStorage<number>('data:upload-index')
    const last = (await storage.getItem(key)) ?? 0
    const first = Math.max(floor, last) + 1
    await storage.setItem(key, first + count - 1)
    return first
  }

  const next = (locks.get(key) ?? Promise.resolve()).then(run, run)
  locks.set(
    key,
    next.catch(() => {})
  )
  return next
}
