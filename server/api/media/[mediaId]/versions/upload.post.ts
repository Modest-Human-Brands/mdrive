import { defineEventHandler, getRouterParam, HTTPError, readValidatedBody } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { randomUUID } from 'uncrypto'
import { z } from 'zod'

import type { Resource } from '~/server/types'
import { cachedMedia, currentVersionRow, notionDbIds, versionRows } from '~/server/utils/media-versions'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertMediaAccess, getAuth } from '~/server/utils/org-access'
import mmediaPresign from '~/server/utils/mmedia-presign'
import reserveIndex from '~/server/utils/reserve-index'
import { uploadFileSchema } from '~/server/utils/upload-file-schema'

const bodySchema = z.object({
  file: uploadFileSchema,
  note: z.string().trim().max(1000).optional(),
})

/**
 * Starts a new version of a file: returns a presigned upload URL for the next version number.
 * The media keeps its id. Poll `GET /api/media/uploads/:batchId` for progress; the media shows the new file once it is processed.
 */
export default defineEventHandler(async (event) => {
  try {
    const mediaId = notionNormalizeId(getRouterParam(event, 'mediaId')!.toString())
    await assertMediaAccess(event, [mediaId])

    const { file, note } = await readValidatedBody(event, (data) => bodySchema.parse(data))

    const media = await cachedMedia(mediaId)
    const { orgSlug, orgId, name: userName } = getAuth(event)
    const versionDbId = notionDbIds().version

    // The kind of a file cannot change between versions.
    const kind = media.properties.Type?.select?.name?.toLowerCase() === 'video' ? 'video' : 'photo'
    if ((file.mimeType.startsWith('video/') ? 'video' : 'photo') !== kind) {
      throw new HTTPError({
        statusCode: 400,
        statusMessage: `A new version of a ${kind} must be a ${kind}`,
      })
    }

    const projectPageId = media.properties.Project?.relation?.[0]?.id
    const project = projectPageId ? (await useStorage<Resource<'project'>>('data:resource:project').getItem(notionNormalizeId(projectPageId)))?.record : undefined
    const org = (await useStorage<Resource<'organization'>>('data:resource:organization').getItem(notionNormalizeId(orgId)))?.record
    const mediaIndex = (media.properties as Record<string, any>).Index?.number
    if (!project?.properties?.Index?.number || !org?.properties?.Index?.number || !mediaIndex) {
      throw new HTTPError({
        statusCode: 409,
        statusMessage: 'The organization, project and media need an Index in Notion before versions can be uploaded',
      })
    }

    const rows = await versionRows(media.id)
    const current = currentVersionRow(media)
    // The cache can lag behind a version that just finished, so the page's own Version Index is read live,
    // and numbers already handed out to uploads in progress are never reused.
    const livePage = (await notion.pages.retrieve({ page_id: media.id })) as unknown as {
      properties: Record<string, any>
    }
    const liveVersion = Number(livePage.properties['Version Index']?.number ?? current.version)
    const version = await reserveIndex(`version:${notionNormalizeId(media.id)}`, Math.max(current.version, liveVersion, ...rows.map((r) => r.version)))

    // Keep the history complete: the file shown today becomes version N in the Versions database.
    if (versionDbId && !rows.some((r) => r.version === current.version)) {
      await notion.pages.create({
        parent: { data_source_id: versionDbId },
        properties: {
          Name: { title: [{ text: { content: `v${current.version} ${current.filename}` } }] },
          Media: { relation: [{ id: media.id }] },
          Version: { number: current.version },
          'File Name': { rich_text: [{ text: { content: current.filename } }] },
          ...(current.uploadedBy ? { 'Uploaded By': { rich_text: [{ text: { content: current.uploadedBy } }] } } : {}),
          ...(current.sizeBytes ? { Size: { number: current.sizeBytes } } : {}),
        },
      })
    }

    const pad = (n: number, width: number) => String(n).padStart(width, '0')
    const ext = file.filename.includes('.') ? file.filename.slice(file.filename.lastIndexOf('.')).toLowerCase() : ''
    const stem = `${kind}-${pad(org.properties.Index.number, 4)}-${pad(project.properties.Index.number, 4)}-${pad(mediaIndex, 4)}-${pad(version, 3)}`
    const newFilename = `${stem}${ext}`
    const projectKey = notionNormalizeId(project.id)

    const objectKey = `upload/${orgSlug}/${projectKey}/${newFilename}`
    const uploadUrl = (await mmediaPresign([{ key: objectKey, mimeType: file.mimeType }])).get(objectKey)
    if (!uploadUrl)
      throw new HTTPError({
        statusCode: 502,
        statusMessage: 'Cannot start the upload: MMedia gave no upload URL',
      })

    const batchId = `batch_${randomUUID().slice(0, 8)}`
    const uploadId = `up_${randomUUID().slice(0, 8)}`

    await useStorage('data:upload-file').setItem(stem, { batchId, uploadId })
    await useStorage('data:upload').setItem(batchId, {
      projectId: project.id,
      uploadedBy: userName,
      versionOf: media.id,
      note: note ?? null,
      uploads: [
        {
          uploadId,
          filename: newFilename,
          status: 'pending',
          progressPercent: 0,
          mediaId: media.id,
          error: null,
        },
      ],
    })

    return { batchId, version, uploads: [{ filename: newFilename, uploadId, uploadUrl }] }
  } catch (error: any) {
    console.error('API /media/[mediaId]/versions/upload POST Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
