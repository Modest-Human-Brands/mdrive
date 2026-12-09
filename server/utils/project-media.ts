import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'
import { HTTPError } from 'nitro/h3'

import type { NotionDB, Resource } from '~/server/types'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import notionQueryDb from '~/server/utils/notion-query-db'
import notionTextStringify from '~/server/utils/notion-text-stringify'

export type ReleaseState = 'approved' | 'awaiting' | 'held' | 'release'

type MediaPage = {
  id: string
  properties: {
    Name?: { title: { plain_text: string }[] }
    Status?: { status?: { name?: string } }
  }
}

/**
 * Files of a project read straight from Notion (the synced cache can lag behind approvals).
 * Status names are lower-case.
 */
export async function liveProjectMedia(projectId: string) {
  const project = (await useStorage<Resource<'project'>>('data:resource:project').getItem(notionNormalizeId(projectId)))?.record
  if (!project) {
    throw new HTTPError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const rawDbId = useRuntimeConfig().private.notionDbId
  const notionDbId = (typeof rawDbId === 'string' ? JSON.parse(rawDbId) : rawDbId) as unknown as NotionDB

  const pages = await notionQueryDb<MediaPage>(notion, notionDbId.media, {
    filter: { property: 'Project', relation: { contains: project.id } },
  })

  return pages.map((p) => ({
    id: p.id,
    name: notionTextStringify(p.properties.Name?.title as any) || p.id,
    status: p.properties.Status?.status?.name?.toLowerCase() ?? 'pending',
  }))
}

/** Runs `task` for each id, a few at a time to stay within Notion's rate limit. Stops starting new ones after the first failure. */
async function forEachLimited(ids: string[], task: (id: string) => Promise<void>) {
  const queue = [...ids]
  let failure: unknown
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let id = queue.shift(); id && failure === undefined; id = queue.shift()) {
      try {
        await task(id)
      } catch (error) {
        failure = error
      }
    }
  })
  await Promise.all(workers)
  if (failure !== undefined) throw failure
}

/**
 * Sets the Notion status of many files. If one update fails the rest are not started and the error says how many
 * files may already have changed. Callers accept a retry of the same request (already changed files are skipped there).
 */
export async function setMediaStatus(ids: string[], status: 'Approved' | 'Awaiting' | 'Held' | 'Release') {
  let done = 0
  try {
    await forEachLimited(ids, async (id) => {
      await notion.pages.update({
        page_id: id,
        properties: { Status: { status: { name: status } } },
      })
      done += 1
    })
  } catch (error: any) {
    console.error('[project-media] status update failed', error)
    throw new HTTPError({
      statusCode: 502,
      statusMessage: `Notion did not accept every update (${done} of ${ids.length} changed). Try the same request again.`,
    })
  }
}

/** Current Notion status (lower-case) of files, read live. A page that cannot be read counts as unknown. */
export async function liveMediaStatuses(ids: string[]) {
  const statuses = new Map<string, string>()
  await forEachLimited(ids, async (id) => {
    const page = (await notion.pages.retrieve({ page_id: id })) as unknown as {
      properties: { Status?: { status?: { name?: string } } }
    }
    statuses.set(id, page.properties.Status?.status?.name?.toLowerCase() ?? 'pending')
  })
  return statuses
}

/** Who asked for the files now awaiting release, and when. Kept per project; the latest request replaces the earlier one. */
export type ReleaseRequestInfo = { by: string; at: string }

const releaseRequestStorage = () => useStorage<ReleaseRequestInfo>('data:release-request')

export const saveReleaseRequest = (projectId: string, info: ReleaseRequestInfo) => releaseRequestStorage().setItem(notionNormalizeId(projectId), info)

/** Current release state of a project's files. `request` is set only while files are awaiting. */
export async function releaseOverview(projectId: string, media: { id: string; name: string; status: string }[]) {
  const items = media.filter((m) => ['awaiting', 'held', 'release'].includes(m.status)).map((m) => ({ mediaId: m.id, filename: m.name, state: m.status as ReleaseState }))
  const count = (s: string) => items.filter((i) => i.state === s).length
  const summary = { awaiting: count('awaiting'), held: count('held'), released: count('release') }
  const request = summary.awaiting > 0 ? ((await releaseRequestStorage().getItem(notionNormalizeId(projectId))) ?? null) : null

  return { projectId, summary, items, request }
}
