import { defineEventHandler, getRouterParam, HTTPError, readValidatedBody } from 'nitro/h3'
import { z } from 'zod'

import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertClient, assertProjectAccess, getAuth } from '~/server/utils/org-access'
import { liveProjectMedia, releaseOverview, saveReleaseRequest, setMediaStatus } from '~/server/utils/project-media'

const bodySchema = z.object({ mediaIds: z.array(z.string()).min(1).max(500) })

/** A client asks for approved files to be released: they become "awaiting". */
export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))
    await assertProjectAccess(event, projectId)
    assertClient(event)

    const { mediaIds } = await readValidatedBody(event, (data) => bodySchema.parse(data))
    const wanted = new Set(mediaIds.map((id) => notionNormalizeId(id)))

    const media = await liveProjectMedia(projectId)
    const byKey = new Map(media.map((m) => [notionNormalizeId(m.id), m]))

    const unknown = [...wanted].filter((id) => !byKey.has(id))
    if (unknown.length > 0) {
      throw new HTTPError({
        statusCode: 404,
        statusMessage: 'Some files do not belong to this project',
      })
    }

    // Files already awaiting are accepted too, so a request that failed halfway can be sent again.
    const notApproved = [...wanted].filter((id) => !['approved', 'awaiting'].includes(byKey.get(id)!.status))
    if (notApproved.length > 0) {
      throw new HTTPError({
        statusCode: 409,
        statusMessage: `${notApproved.length} file(s) are not approved, so they cannot be requested for release`,
      })
    }

    await setMediaStatus(
      [...wanted].filter((id) => byKey.get(id)!.status === 'approved').map((id) => byKey.get(id)!.id),
      'Awaiting'
    )

    await saveReleaseRequest(projectId, {
      by: getAuth(event).name ?? 'The client',
      at: new Date().toISOString(),
    })

    return await releaseOverview(
      projectId,
      media.map((m) => (wanted.has(notionNormalizeId(m.id)) ? { ...m, status: 'awaiting' } : m))
    )
  } catch (error: any) {
    console.error('API projects/[projectId]/release-request POST Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
