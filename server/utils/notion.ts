import { Client } from '@notionhq/client'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'

import type { NotionDB, Resource, ResourceType } from '~/server/types'
import { forgetMediaReleases } from '~/server/utils/media-release'
import notionNormalizeId from '~/server/utils/notion-normalize-id'

/**
 * The synced cache is refreshed every 15 minutes. A page this server writes is put into the cache right away
 * (Notion returns the whole page), so lists do not show the old state after an upload or a decision.
 */
async function writeThrough(page: unknown) {
  try {
    const record = page as {
      id?: string
      parent?: { data_source_id?: string; database_id?: string }
    }
    const parentId = record.parent?.data_source_id ?? record.parent?.database_id
    if (!record.id || !parentId) return

    const raw = useRuntimeConfig().private.notionDbId
    const dbIds = (typeof raw === 'string' ? JSON.parse(raw) : raw) as unknown as NotionDB
    const type = (['organization', 'contact', 'project', 'media'] as ResourceType[]).find((t) => dbIds[t] && notionNormalizeId(dbIds[t]) === notionNormalizeId(parentId))
    if (!type) return

    const storage = useStorage<Resource>(`data:resource:${type}`)
    const key = notionNormalizeId(record.id)
    const resource = (await storage.getItem(key)) ?? {
      type,
      notificationStatus: false,
      record: page as never,
    }
    resource.record = page as never
    await storage.setItem(key, resource)
    // A release, an undo or a new upload must reach /media at once, not after the release index expires.
    if (type === 'media') forgetMediaReleases()
  } catch (error) {
    // The next sync fixes the cache; a failed write-through must never fail the request.
    console.warn('[notion] cache write-through failed', error)
  }
}

const notionClientSingleton = () => {
  const client = new Client({
    auth: process.env.NOTION_API_KEY,
    baseUrl: process.env.NOTION_API_BASE_URL || undefined,
  })

  for (const method of ['create', 'update'] as const) {
    const original = client.pages[method].bind(client.pages) as (args: never) => Promise<unknown>
    ;(client.pages as unknown as Record<string, unknown>)[method] = async (args: never) => {
      const page = await original(args)
      await writeThrough(page)
      return page
    }
  }

  return client
}

// eslint-disable-next-line no-shadow-restricted-names
declare const globalThis: {
  notionGlobal: ReturnType<typeof notionClientSingleton>
}

const notion = globalThis.notionGlobal ?? notionClientSingleton()

export default notion

if (process.env.NODE_ENV !== 'production') globalThis.notionGlobal = notion
