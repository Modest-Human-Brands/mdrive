import { defineEventHandler, HTTPError, readValidatedBody } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'

import type { NotionDB, NotionProject, Resource } from '~/server/types'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import notionQueryDb from '~/server/utils/notion-query-db'
import notionTextStringify from '~/server/utils/notion-text-stringify'
import { assertTeam, getAuth } from '~/server/utils/org-access'

const bodySchema = z.object({
  name: z.string().trim().min(1, 'Project name is required').max(120),
  // YYYY-MM-DD; defaults to today.
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
    .optional(),
})

/**
 * Creates a project for the caller's organization. File names use the project's Index, so the next one in this
 * organization is picked here (highest + 1, read live from Notion). Starts at status "Plan".
 */
export default defineEventHandler(async (event) => {
  try {
    assertTeam(event)
    const { orgId } = getAuth(event)
    const { name, date } = await readValidatedBody(event, (data) => bodySchema.parse(data))

    const rawDbId = useRuntimeConfig().private.notionDbId
    const notionDbId = (typeof rawDbId === 'string' ? JSON.parse(rawDbId) : rawDbId) as unknown as NotionDB

    const existing = await notionQueryDb<{ properties: { Index?: { number: number | null } } }>(notion, notionDbId.project, {
      filter: { property: 'Organization', relation: { contains: orgId } },
    })
    const nextIndex = Math.max(0, ...existing.map((p) => p.properties.Index?.number ?? 0)) + 1

    const startDate = date ?? new Date().toISOString().slice(0, 10)

    const page = (await notion.pages.create({
      parent: { data_source_id: notionDbId.project },
      properties: {
        Name: { title: [{ text: { content: name } }] },
        Date: { date: { start: startDate } },
        Status: { status: { name: 'Plan' } },
        Organization: { relation: [{ id: orgId }] },
        Index: { number: nextIndex },
      },
    })) as unknown as NotionProject

    // Make it visible and accessible straight away instead of after the next sync.
    await useStorage<Resource<'project'>>('data:resource:project').setItem(notionNormalizeId(page.id), {
      type: 'project',
      notificationStatus: false,
      record: page,
    })

    event.res.status = 201

    return {
      id: page.id,
      slug: page.properties?.Slug?.formula?.string || page.id,
      title: notionTextStringify(page.properties?.Name?.title) || name,
      date: startDate,
      status: 'Plan',
      mediaCount: { photo: 0, video: 0 },
      awaitingReview: 0,
      previewImages: [] as string[],
    }
  } catch (error: any) {
    console.error('API /projects POST Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
