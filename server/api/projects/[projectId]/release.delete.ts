import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'

import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertProjectAccess, assertTeam } from '~/server/utils/org-access'
import { liveProjectMedia, releaseOverview, setMediaStatus } from '~/server/utils/project-media'

/** Team undo: released and held files go back to "approved". Archived files are not touched. */
export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))
    await assertProjectAccess(event, projectId)
    assertTeam(event)

    const media = await liveProjectMedia(projectId)
    const revert = media.filter((m) => m.status === 'release' || m.status === 'held')

    await setMediaStatus(
      revert.map((m) => m.id),
      'Approved'
    )

    const reverted = new Set(revert.map((m) => m.id))
    return {
      ...(await releaseOverview(
        projectId,
        media.map((m) => (reverted.has(m.id) ? { ...m, status: 'approved' } : m))
      )),
      reverted: revert.length,
    }
  } catch (error: any) {
    console.error('API projects/[projectId]/release DELETE Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
