import { defineEventHandler, readValidatedBody, HTTPError } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'
import type { NotionMedia, Resource } from '~/server/types'
import { assertMediaAccess, assertProjectAccess, getAuth } from '~/server/utils/org-access'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import r2Drive from '~/server/utils/r2-drive'
import notionTextStringify from '~/server/utils/notion-text-stringify'

import resolveExtension from '~/server/utils/resolve-extension'
import r2GetPresignedDownloadUrl from '~/server/utils/r2-get-presigned-download-url'

const downloadSchema = z
  .object({
    projectId: z.string(),
    mediaIds: z.array(z.string()).optional(),
    params: z
      .object({
        version: z.string().optional(),
        status: z.enum(['plan', 'pending', 'approved', 'rejected', 'release']).optional(),
      })
      .default({}),
  })
  .refine((data) => data.mediaIds || data.projectId, {
    message: 'Must provide either an array of mediaIds or a projectId',
  })

export default defineEventHandler(async (event) => {
  try {
    const { projectId, mediaIds, params } = await readValidatedBody(event, (data) => downloadSchema.parse(data))

    await assertProjectAccess(event, projectId)

    const orgId = getAuth(event).orgSlug

    const mediaStorage = useStorage<Resource<'media'>>(`data:resource:media`)
    const mediaKeys = await mediaStorage.getKeys()
    const allMedia = (await mediaStorage.getItems(mediaKeys)).flatMap(({ value }) => value?.record || [])

    const projectKey = notionNormalizeId(projectId)

    let targetMedia: NotionMedia[] = []

    if (mediaIds && mediaIds.length > 0) {
      const mediaKeys = new Set(mediaIds.map((id) => notionNormalizeId(id)))
      // The object key is built from this project, so a file from another project would point at the wrong object.
      targetMedia = allMedia.filter(({ id, properties }) => mediaKeys.has(notionNormalizeId(id)) && properties.Project?.relation?.some((r) => notionNormalizeId(r.id) === projectKey))
    } else if (projectId) {
      targetMedia = allMedia.filter(({ properties }) => {
        const matchesProject = properties.Project?.relation?.some((r) => notionNormalizeId(r.id) === projectKey)
        const matchesStatus = params.status ? properties.Status.status.name.toLowerCase() === params.status.toLowerCase() : true

        return matchesProject && matchesStatus
      })
    }

    if (targetMedia.length === 0) {
      throw new HTTPError({ statusCode: 404, statusMessage: 'No media found matching criteria' })
    }

    // Every file must belong to the caller's organization, whichever way it was selected.
    await assertMediaAccess(
      event,
      targetMedia.map(({ id }) => id)
    )

    const expiresInSeconds = 3600

    const assets = await Promise.all(
      targetMedia.map(async ({ id: mediaId, properties }) => {
        const filename = notionTextStringify(properties.Name?.title)
        const slug = properties.Slug.formula.string
        const ext = resolveExtension(properties.Type?.select?.name, filename)
        const objectKey = `processed/${orgId}/${projectKey}/${slug}.${ext}`

        const driveEndpoint = useRuntimeConfig().private.driveR2Endpoint
        const driveBucket = useRuntimeConfig().private.driveR2Bucket
        const downloadUrl = await r2GetPresignedDownloadUrl(r2Drive, `${driveEndpoint}/${driveBucket}`, objectKey, expiresInSeconds)

        return {
          mediaId,
          filename,
          downloadUrl,
        }
      })
    )

    return {
      updatedCount: assets.length,
      expiresIn: expiresInSeconds,
      assets,
    }
  } catch (error: any) {
    console.error('API /media/downloads POST Error:', error)

    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
