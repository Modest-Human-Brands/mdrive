import { defineEventHandler, HTTPError, readValidatedBody } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { randomUUID } from 'uncrypto'
import { z } from 'zod'

import type { Resource } from '~/server/types'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import notionTextStringify from '~/server/utils/notion-text-stringify'
import { assertMediaAccess, assertProjectAccess, getAuth } from '~/server/utils/org-access'
import resolveExtension from '~/server/utils/resolve-extension'
import { startZip, ZIP_MAX_BYTES, ZIP_MAX_FILES, zipJobStorage, type ZipJob } from '~/server/utils/zip-jobs'

const bodySchema = z.object({
  projectId: z.string(),
  mediaIds: z.array(z.string()).min(1, 'Choose at least one file'),
})

/** Starts building a zip of the chosen files. Returns 202 with a job id; poll `GET /api/media/downloads/zip/:jobId`. */
export default defineEventHandler(async (event) => {
  try {
    const { projectId, mediaIds } = await readValidatedBody(event, (data) => bodySchema.parse(data))

    await assertProjectAccess(event, projectId)
    await assertMediaAccess(event, mediaIds)

    const unique = [...new Set(mediaIds.map((id) => notionNormalizeId(id)))]
    if (unique.length > ZIP_MAX_FILES) {
      throw new HTTPError({
        statusCode: 413,
        statusMessage: `A zip holds at most ${ZIP_MAX_FILES} files. Download in parts.`,
      })
    }

    const projectKey = notionNormalizeId(projectId)
    const mediaStorage = useStorage<Resource<'media'>>('data:resource:media')
    const { orgSlug, memberId } = getAuth(event)
    const userId = memberId ?? ''

    let totalBytes = 0
    const files = []
    for (const key of unique) {
      const media = (await mediaStorage.getItem(key))?.record
      if (!media || !media.properties.Project?.relation?.some((r) => notionNormalizeId(r.id) === projectKey)) {
        throw new HTTPError({
          statusCode: 404,
          statusMessage: 'Some files do not belong to this project',
        })
      }

      const filename = notionTextStringify(media.properties.Name?.title)
      const slug = media.properties.Slug.formula.string
      const name = `${slug}.${resolveExtension(media.properties.Type?.select?.name, filename)}`

      totalBytes += media.properties.Size?.number ?? 0
      files.push({ name, key: `processed/${orgSlug}/${projectKey}/${name}` })
    }

    if (totalBytes > ZIP_MAX_BYTES) {
      throw new HTTPError({
        statusCode: 413,
        statusMessage: 'These files are larger than 2 GB in total. Download in parts.',
      })
    }

    const job: ZipJob = {
      jobId: `zip_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      orgSlug,
      projectId: projectKey,
      userId,
      fileCount: files.length,
      createdAt: Date.now(),
    }
    await zipJobStorage().setItem(job.jobId, job)

    // MMedia builds the zip and keeps the file; a job it never accepted is forgotten again.
    try {
      await startZip(job, files)
    } catch (error) {
      await zipJobStorage().removeItem(job.jobId)
      throw error
    }

    event.res.status = 202
    return { jobId: job.jobId, state: 'preparing', fileCount: job.fileCount }
  } catch (error: any) {
    console.error('API /media/downloads/zip POST Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
