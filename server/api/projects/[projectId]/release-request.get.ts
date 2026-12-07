import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'

import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertProjectAccess } from '~/server/utils/org-access'
import { liveProjectMedia, releaseOverview } from '~/server/utils/project-media'

/** Current release request of a project and the state of each file in it. Clients and team. */
export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))
    await assertProjectAccess(event, projectId)

    return await releaseOverview(projectId, await liveProjectMedia(projectId))
  } catch (error: any) {
    console.error('API projects/[projectId]/release-request GET Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
