import { defineEventHandler, getRouterParam, HTTPError, readValidatedBody } from 'nitro/h3'
import { z } from 'zod'

import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertProjectAccess, assertTeam } from '~/server/utils/org-access'
import { liveProjectMedia, releaseOverview, setMediaStatus } from '~/server/utils/project-media'

const bodySchema = z.object({ holdBack: z.array(z.string()).max(500).default([]) })

/** Team release: every awaiting file becomes "release", except the ones held back, which become "held". */
export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))
    await assertProjectAccess(event, projectId)
    assertTeam(event)

    const { holdBack } = await readValidatedBody(event, (data) => bodySchema.parse(data ?? {}))
    const held = new Set(holdBack.map((id) => notionNormalizeId(id)))

    const media = await liveProjectMedia(projectId)
    const awaiting = media.filter((m) => m.status === 'awaiting')
    // Files already held by an earlier attempt that failed halfway count as held-back, so the same request can be sent again.
    const alreadyHeld = media.filter((m) => m.status === 'held')

    if (awaiting.length === 0) {
      throw new HTTPError({ statusCode: 409, statusMessage: 'No files are awaiting release' })
    }

    const holdable = new Set([...awaiting, ...alreadyHeld].map((m) => notionNormalizeId(m.id)))
    const notAwaiting = [...held].filter((id) => !holdable.has(id))
    if (notAwaiting.length > 0) {
      throw new HTTPError({
        statusCode: 409,
        statusMessage: `${notAwaiting.length} held-back file(s) are not awaiting release`,
      })
    }

    const toHold = awaiting.filter((m) => held.has(notionNormalizeId(m.id)))
    const toRelease = awaiting.filter((m) => !held.has(notionNormalizeId(m.id)))

    await setMediaStatus(
      toRelease.map((m) => m.id),
      'Release'
    )
    await setMediaStatus(
      toHold.map((m) => m.id),
      'Held'
    )

    const next = new Map([...toRelease.map((m) => [m.id, 'release'] as const), ...toHold.map((m) => [m.id, 'held'] as const)])
    return await releaseOverview(
      projectId,
      media.map((m) => ({ ...m, status: next.get(m.id) ?? m.status }))
    )
  } catch (error: any) {
    console.error('API projects/[projectId]/release POST Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
