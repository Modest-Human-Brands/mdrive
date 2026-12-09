import { defineEventHandler, readValidatedBody, HTTPError } from 'nitro/h3'
import { z } from 'zod'
import { useStorage } from 'nitro/storage'
import notion from '~/server/utils/notion'
import { assertMediaAccess, assertProjectAccess, assertTeam } from '~/server/utils/org-access'
import { liveMediaStatuses } from '~/server/utils/project-media'
import { forgetMediaReleases } from '~/server/utils/media-release'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import type { Resource } from '~/server/types'

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('delete'),
    mediaIds: z.array(z.string()).min(1),
  }),
  z.object({
    action: z.literal('approve'),
    mediaIds: z.array(z.string()).min(1),
    params: z.object({ status: z.enum(['approved', 'rejected', 'pending']) }),
  }),
  z.object({
    action: z.literal('move'),
    mediaIds: z.array(z.string()).min(1),
    params: z.object({ targetProjectId: z.string() }),
  }),
])

export default defineEventHandler(async (event) => {
  try {
    const body = await readValidatedBody(event, (data) => actionSchema.parse(data))

    await assertMediaAccess(event, body.mediaIds)
    // Removing or moving files is for the team; clients decide on files through review and release requests.
    if (body.action !== 'approve') assertTeam(event)
    if (body.action === 'move') await assertProjectAccess(event, body.params.targetProjectId)

    switch (body.action) {
      // ==========================================
      // ACTION: DELETE (Soft Archive in Notion)
      // ==========================================
      case 'delete': {
        await Promise.all(
          body.mediaIds.map((id) =>
            notion.pages.update({
              page_id: id,
              archived: true,
            })
          )
        )

        // The synced cache never drops pages, so take them out here; otherwise lists show them until a restart.
        const mediaStorage = useStorage<Resource<'media'>>('data:resource:media')
        await Promise.all(body.mediaIds.map((id) => mediaStorage.removeItem(notionNormalizeId(id))))
        forgetMediaReleases()

        return {
          success: true,
          updatedCount: body.mediaIds.length,
          message: `${body.mediaIds.length} items moved to trash (30-day retention).`,
          data: null,
        }
      }

      // ==========================================
      // ACTION: APPROVE / STATUS CHANGE
      // ==========================================
      case 'approve': {
        const formattedStatus = body.params.status.charAt(0).toUpperCase() + body.params.status.slice(1)
        const now = new Date().toISOString()

        // Files in the release flow (or archived) change only through that flow.
        const current = await liveMediaStatuses(body.mediaIds)
        const locked = [...current.values()].filter((s) => ['awaiting', 'held', 'release', 'archive'].includes(s))
        if (locked.length > 0) {
          throw new HTTPError({
            statusCode: 409,
            statusMessage: `${locked.length} file(s) are in the release flow or archived and cannot be changed here`,
          })
        }

        await Promise.all(
          body.mediaIds.map((id) =>
            notion.pages.update({
              page_id: id,
              properties: {
                Status: {
                  status: { name: formattedStatus },
                },
              },
            })
          )
        )

        const updatedAssets = body.mediaIds.map((id) => ({
          mediaId: id,
          status: body.params.status,
          updatedAt: now,
        }))

        return {
          success: true,
          updatedCount: body.mediaIds.length,
          message: 'Media approval state updated successfully.',
          data: {
            assets: updatedAssets,
          },
        }
      }

      // ==========================================
      // ACTION: MOVE TO NEW PROJECT
      // ==========================================
      case 'move': {
        const { targetProjectId } = body.params
        const projectStorage = useStorage<Resource<'project'>>(`data:resource:project`)

        const projectKeys = await projectStorage.getKeys()
        const projects = (await projectStorage.getItems(projectKeys)).flatMap(({ value }) => value?.record || [])
        const targetProject = projects.find((p) => notionNormalizeId(p.id) === notionNormalizeId(targetProjectId))

        if (!targetProject) {
          throw new HTTPError({ statusCode: 404, statusMessage: 'Target project not found' })
        }

        const targetNotionId = targetProject.id

        await Promise.all(
          body.mediaIds.map((id) =>
            notion.pages.update({
              page_id: id,
              properties: {
                Project: {
                  relation: [{ id: targetNotionId }],
                },
              },
            })
          )
        )

        // Lists find a project's files by the "Project Slug" rollup, which Notion recomputes later; set it now.
        const mediaStorage = useStorage<Resource<'media'>>('data:resource:media')
        const targetSlug = targetProject.properties.Slug.formula.string
        await Promise.all(
          body.mediaIds.map(async (id) => {
            const key = notionNormalizeId(id)
            const cached = await mediaStorage.getItem(key)
            if (!cached?.record) return
            const properties = cached.record.properties as Record<string, any>
            properties.Project = { ...properties.Project, relation: [{ id: targetNotionId }] }
            properties['Project Slug'] = {
              ...properties['Project Slug'],
              type: 'rollup',
              rollup: {
                type: 'array',
                array: [{ type: 'formula', formula: { type: 'string', string: targetSlug } }],
              },
            }
            await mediaStorage.setItem(key, cached)
          })
        )
        forgetMediaReleases()

        return {
          success: true,
          updatedCount: body.mediaIds.length,
          message: `${body.mediaIds.length} assets successfully relocated to target project.`,
          data: null,
        }
      }
    }
  } catch (error: any) {
    console.error('API /media/action POST Error:', error)
    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.message || 'Internal Server Error',
    })
  }
})
