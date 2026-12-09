import { useStorage } from 'nitro/storage'
import type { Resource } from '~/server/types'

/**
 * How long one scan of the media cache answers. Every change to media in this server (a status set through Notion,
 * a move, a delete, a sync) calls `forgetMediaReleases`, so a release, an undo or a new upload is honoured at once; the
 * interval only bounds how long a change made in Notion directly waits, which the 15-minute sync bounds anyway.
 */
const TTL_MS = 15_000

type Index = Map<string, boolean>
let cache: { at: number; bySlug: Index } | undefined
let loading: Promise<Index> | undefined
/** Bumped by every change, so a scan that started before it never fills the cache with what it read. */
let generation = 0

/** One scan at a time: requests that arrive while it runs share its result. */
function load(now: number): Promise<Index> {
  if (loading) return loading
  const started = generation
  const scan = (async () => {
    try {
      const storage = useStorage<Resource<'media'>>('data:resource:media')
      const items = await storage.getItems(await storage.getKeys())
      const bySlug: Index = new Map()
      for (const { value } of items) {
        const properties = value?.record?.properties
        const itemSlug = properties?.Slug?.formula?.string
        if (itemSlug) bySlug.set(itemSlug, properties.Status?.status?.name?.toLowerCase() === 'release')
      }
      if (started === generation) cache = { at: now, bySlug }
      return bySlug
    } finally {
      if (loading === scan) loading = undefined
    }
  })()
  loading = scan
  return scan
}

/** Drops the index; call it after any change to the media cache. */
export function forgetMediaReleases() {
  generation++
  cache = undefined
  loading = undefined
}

/** Whether the media with this slug is published (status Release); undefined when no such media exists. */
export default async function isMediaReleased(slug: string, now = Date.now()): Promise<boolean | undefined> {
  if (cache && now - cache.at <= TTL_MS) return cache.bySlug.get(slug)
  return (await load(now)).get(slug)
}
