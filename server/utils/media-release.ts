import { useStorage } from 'nitro/storage'
import type { Resource } from '~/server/types'

const TTL_MS = 15_000
let cache: { at: number; bySlug: Map<string, boolean> } | undefined

/** Whether the media with this slug is published (status Release); undefined when no such media exists. */
export default async function isMediaReleased(slug: string, now = Date.now()): Promise<boolean | undefined> {
  if (!cache || now - cache.at > TTL_MS) {
    const storage = useStorage<Resource<'media'>>('data:resource:media')
    const items = await storage.getItems(await storage.getKeys())
    const bySlug = new Map<string, boolean>()
    for (const { value } of items) {
      const properties = value?.record?.properties
      const itemSlug = properties?.Slug?.formula?.string
      if (itemSlug) bySlug.set(itemSlug, properties.Status?.status?.name?.toLowerCase() === 'release')
    }
    cache = { at: now, bySlug }
  }
  return cache.bySlug.get(slug)
}
