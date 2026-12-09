import { defineEventHandler, getRouterParam, HTTPError, readValidatedBody } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'

import type { Resource } from '~/server/types'
import notion from '~/server/utils/notion'
import { assertProjectAccess, assertTeam } from '~/server/utils/org-access'
import notionNormalizeId from '~/server/utils/notion-normalize-id'

const publishSchema = z.object({
  notify: z.boolean(),
})

export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))

    await assertProjectAccess(event, projectId)
    assertTeam(event)

    const { notify } = await readValidatedBody(event, publishSchema)

    const projectStorage = useStorage<Resource<'project'>>(`data:resource:project`)

    const filteredProject = (await projectStorage.getItem(projectId))?.record

    if (!filteredProject) {
      throw new HTTPError({ statusCode: 404, statusMessage: 'Project not found' })
    }

    console.log(`[STATE UPDATE] Updating Notion page ${filteredProject.id} to "Published"`)
    await notion.pages.update({
      page_id: filteredProject.id,
      properties: {
        Status: {
          status: {
            name: 'Delivered',
          },
        },
      },
    })

    return {
      notify,
    }
  } catch (error: any) {
    console.error('API projects/[projectId]/publish POST Error:', error)

    const statusCode = error.status || error.statusCode || 500
    const statusMessage = error.message || 'Internal Server Error'

    throw new HTTPError({
      statusCode,
      statusMessage,
    })
  }
})
