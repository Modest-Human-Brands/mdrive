import { defineEventHandler, getRouterParam, HTTPError, readValidatedBody } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'

import type { Resource } from '~/server/types'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertProjectAccess, assertTeam } from '~/server/utils/org-access'

const STATUSES = ['Plan', 'Shoot', 'Edit', 'Delivered'] as const

const bodySchema = z.object({ status: z.enum(STATUSES) })

/** Team: moves a project to another stage (Plan, Shoot, Edit, Delivered). */
export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))
    await assertProjectAccess(event, projectId)
    assertTeam(event)

    const { status } = await readValidatedBody(event, (data) => bodySchema.parse(data))

    const project = (await useStorage<Resource<'project'>>('data:resource:project').getItem(projectId))?.record
    if (!project) throw new HTTPError({ statusCode: 404, statusMessage: 'Project not found' })

    // notion.pages.update also refreshes the cached project, so lists show the change at once.
    await notion.pages.update({
      page_id: project.id,
      properties: { Status: { status: { name: status } } },
    })

    return { id: project.id, status }
  } catch (error: any) {
    console.error('API projects/[projectId] PATCH Error:', error)
    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
