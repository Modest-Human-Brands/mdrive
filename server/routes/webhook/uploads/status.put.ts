import { defineEventHandler, HTTPError, readValidatedBody } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'
import type { NotionDB, Resource } from '~/server/types'
import findMediaPage from '~/server/utils/find-media-page'
import mediaFacts from '~/server/utils/media-facts'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'

type UploadRow = {
  uploadId: string
  filename: string
  status: string
  progressPercent: number
  mediaId: string | null
  error: string | null
  metadata?: unknown
}
type BatchData = {
  projectId: string
  uploadedBy?: string | null
  versionOf?: string | null
  note?: string | null
  uploads: UploadRow[]
}

export default defineEventHandler(async (event) => {
  try {
    const { batchId, uploadId, filename, status, progressPercent, error, data } = await readValidatedBody(
      event,
      z.object({
        batchId: z.string().optional(),
        uploadId: z.string().optional(),
        filename: z.string(),
        status: z.enum(['pending', 'processing', 'completed', 'failed']),
        progressPercent: z.number(),
        // Accepted for compatibility but never trusted: the page id is resolved here.
        mediaId: z.string().nullable().optional(),
        projectId: z.string().optional(),
        error: z.string().nullable(),
        data: z
          .object({
            metadata: z.any().optional(),
          })
          .nullable()
          .optional(),
      })
    )

    const uploadMetaStorage = useStorage('data:upload')
    const config = useRuntimeConfig()
    const rawDbId = config.private.notionDbId
    const notionDbId = (typeof rawDbId === 'string' ? JSON.parse(rawDbId) : rawDbId) as unknown as NotionDB

    const nameKey = filename.replace(/\.[^.]+$/, '')
    const parts = nameKey.split('-')
    const orgIndex = Number.parseInt(parts[1], 10)
    const projectIndex = Number.parseInt(parts[2], 10)
    const mediaIndex = Number.parseInt(parts[3], 10)
    const versiontIndex = Number.parseInt(parts[4], 10)

    if ([orgIndex, projectIndex, mediaIndex, versiontIndex].some((n) => Number.isNaN(n))) {
      throw new HTTPError({
        statusCode: 400,
        statusMessage: 'Filename must look like <kind>-<org>-<project>-<media>-<version>',
      })
    }

    // Which upload does this callback belong to? Callbacks may omit the batch.
    const batchRef = batchId && uploadId ? { batchId, uploadId } : await useStorage<{ batchId: string; uploadId: string }>('data:upload-file').getItem(nameKey)
    if (!batchRef) {
      throw new HTTPError({ statusCode: 404, statusMessage: 'Unknown upload filename' })
    }

    const orgStorage = useStorage<Resource<'organization'>>('data:resource:organization')
    const projectStorage = useStorage<Resource<'project'>>('data:resource:project')

    const orgs = (await orgStorage.getItems(await orgStorage.getKeys())).flatMap(({ value }) => value?.record || [])
    const projects = (await projectStorage.getItems(await projectStorage.getKeys())).flatMap(({ value }) => value?.record || [])

    const targetOrg = orgs.find((o) => o.properties?.Index?.number === orgIndex)

    const batchData = await uploadMetaStorage.getItem<BatchData>(batchRef.batchId)
    const uploadRow = batchData?.uploads?.find((u) => u.uploadId === batchRef.uploadId)
    const versionOf = batchData?.versionOf ?? null

    // Prefer the project the batch was created for; fall back to the index in the name.
    const batchProjectKey = batchData?.projectId ? notionNormalizeId(batchData.projectId) : null
    const targetProject = (batchProjectKey && projects.find((p) => notionNormalizeId(p.id) === batchProjectKey)) || projects.find((p) => p.properties?.Index?.number === projectIndex) || null

    // The page id is ours: a new version belongs to its media, otherwise reuse what an earlier callback stored, else look the page up by indexes.
    let finalMediaId: string | null = versionOf ?? uploadRow?.mediaId ?? null
    if (!finalMediaId && targetProject) {
      finalMediaId = await findMediaPage(targetProject.id, notionDbId.media, mediaIndex, versiontIndex)
    }

    if (versionOf) {
      // A new version only replaces the file the media shows once it is processed, so facts are kept until "completed".
      if (data?.metadata && uploadRow) uploadRow.metadata = data.metadata

      if (status === 'completed' && uploadRow?.status !== 'completed') {
        await applyNewVersion({
          mediaPageId: versionOf,
          version: versiontIndex,
          filename,
          batchData: batchData!,
          facts: uploadRow?.metadata,
          versionDbId: notionDbId.version,
        })
      }
    } else if (data?.metadata) {
      const notionProperties: any = {
        Name: { title: [{ text: { content: filename } }] },
        Index: { number: mediaIndex },
        'Version Index': { number: versiontIndex },
        // A repeated "completed" must not undo a decision made since (approve, reject, release).
        ...(uploadRow?.status === 'completed' ? {} : { Status: { status: { name: status === 'completed' ? 'Pending' : 'Plan' } } }),
        ...mediaFacts(data.metadata, batchData?.uploadedBy),
      }

      if (targetProject) notionProperties.Project = { relation: [{ id: targetProject.id }] }
      if (targetOrg) notionProperties.Organization = { relation: [{ id: targetOrg.id }] }

      if (finalMediaId) {
        await notion.pages.update({ page_id: finalMediaId, properties: notionProperties })
      } else {
        const newPage = await notion.pages.create({
          parent: { data_source_id: notionDbId.media },
          properties: notionProperties,
        })
        finalMediaId = newPage.id
      }
    }

    // MMedia sends metadata at 60% and a bare "completed" at the end: that last call is what makes the file reviewable.
    if (!versionOf && !data?.metadata && status === 'completed' && uploadRow?.status !== 'completed' && finalMediaId) {
      await notion.pages.update({
        page_id: finalMediaId,
        properties: { Status: { status: { name: 'Pending' } } },
      })
    }

    if (batchData && Array.isArray(batchData.uploads)) {
      batchData.uploads = batchData.uploads.map((upload) =>
        upload.uploadId === batchRef.uploadId
          ? {
              ...upload,
              ...(versionOf ? { metadata: uploadRow?.metadata } : {}),
              status,
              progressPercent,
              mediaId: finalMediaId ?? upload.mediaId,
              error,
            }
          : upload
      )

      await uploadMetaStorage.setItem(batchRef.batchId, batchData)
    }

    return { success: true }
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error) {
      throw error
    }

    console.error('Route webhook/uploads PUT Error:', error)
    throw new HTTPError({ statusCode: 500, message: 'Some Unknown Error Found' })
  }
})

/** The processed file of a new version is ready: the media now shows it, and the version is recorded in the Versions database. */
async function applyNewVersion({
  mediaPageId,
  version,
  filename,
  batchData,
  facts,
  versionDbId,
}: {
  mediaPageId: string
  version: number
  filename: string
  batchData: BatchData
  facts: unknown
  versionDbId?: string
}) {
  const mediaProperties: any = {
    'Version Index': { number: version },
    Status: { status: { name: 'Pending' } },
    ...mediaFacts(facts ?? {}, batchData.uploadedBy),
  }
  // Keep the page name in step with the newest file.
  mediaProperties.Name = { title: [{ text: { content: filename } }] }

  await notion.pages.update({ page_id: mediaPageId, properties: mediaProperties })

  if (!versionDbId) return

  const sizeBytes = (mediaProperties.Size as { number: number } | undefined)?.number
  await notion.pages.create({
    parent: { data_source_id: versionDbId },
    properties: {
      Name: { title: [{ text: { content: `v${version} ${filename}` } }] },
      Media: { relation: [{ id: mediaPageId }] },
      Version: { number: version },
      'File Name': { rich_text: [{ text: { content: filename } }] },
      ...(batchData.uploadedBy
        ? {
            'Uploaded By': {
              rich_text: [{ text: { content: batchData.uploadedBy.slice(0, 200) } }],
            },
          }
        : {}),
      ...(batchData.note ? { Note: { rich_text: [{ text: { content: batchData.note.slice(0, 2000) } }] } } : {}),
      ...(sizeBytes ? { Size: { number: sizeBytes } } : {}),
    },
  })
}
