import { defineEventHandler, HTTPError, readValidatedBody } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { randomUUID } from 'uncrypto'
import z from 'zod'
import type { Resource } from '~/server/types'

import { assertProjectAccess, getAuth } from '~/server/utils/org-access'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { notionDbIds } from '~/server/utils/media-versions'
import notion from '~/server/utils/notion'
import notionQueryDb from '~/server/utils/notion-query-db'
import mmediaPresign from '~/server/utils/mmedia-presign'
import reserveIndex from '~/server/utils/reserve-index'
import { MAX_FILES_PER_BATCH, uploadFileSchema } from '~/server/utils/upload-file-schema'

const uploadSchema = z.object({
  projectId: z.string(),
  files: z.array(uploadFileSchema).min(1).max(MAX_FILES_PER_BATCH),
})

export default defineEventHandler(async (event) => {
  try {
    const { projectId, files } = await readValidatedBody(event, uploadSchema)
    await assertProjectAccess(event, projectId)

    // Verified by the org middleware; never re-read from the header.
    const { orgSlug: orgId, orgId: orgPageId } = getAuth(event)

    const batchId = `batch_${randomUUID().slice(0, 8)}`
    const uploadMetaStorage = useStorage('data:upload')
    const projectStorage = useStorage<Resource<'project'>>(`data:resource:project`)
    const orgStorage = useStorage<Resource<'organization'>>(`data:resource:organization`)

    // 1. Resolve Organization Index
    const orgKeys = await orgStorage.getKeys()
    const orgs = (await orgStorage.getItems(orgKeys)).flatMap(({ value }) => value?.record || [])
    const projectKey = notionNormalizeId(projectId)
    const org = orgs.find((o) => o.id === orgPageId)
    if (!org?.properties?.Index?.number) {
      throw new HTTPError({
        statusCode: 409,
        statusMessage: 'Organization has no Index in Notion, so file names cannot be generated',
      })
    }
    const orgIndexStr = String(org.properties.Index.number).padStart(4, '0')

    // 2. Resolve Project Index
    const projectKeys = await projectStorage.getKeys()
    const projects = (await projectStorage.getItems(projectKeys)).flatMap(({ value }) => value?.record || [])
    const project = projects.find((p) => notionNormalizeId(p.id) === projectKey)
    const projectIndexStr = String(project?.properties?.Index?.number || 0).padStart(4, '0')

    if (!project) {
      throw new HTTPError({ statusCode: 404, statusMessage: 'Project not found' })
    }

    // 3. Next media indexes: the highest Index in Notion now (not the cache, not a count), after earlier reservations.
    const liveMedia = await notionQueryDb<{ properties: { Index?: { number: number | null } } }>(notion, notionDbIds().media, {
      filter: { property: 'Project', relation: { contains: project.id } },
    })
    const highest = Math.max(0, ...liveMedia.map((m) => m.properties.Index?.number ?? 0))
    const firstIndex = await reserveIndex(`media:${projectKey}`, highest, files.length)
    let currentMediaCount = firstIndex - 1

    const uploadsResponse: {
      filename: string
      uploadId: string
      uploadUrl: string
      key?: string
    }[] = []
    const signing: { key: string; mimeType: string }[] = []
    const initialStatusList = []

    for (const file of files) {
      const uploadId = `up_${randomUUID().slice(0, 8)}`
      const dotIdx = file.filename.lastIndexOf('.')
      // Lower-case so the processed object name matches what downloads build.
      const ext = dotIdx > 0 ? file.filename.slice(dotIdx).toLowerCase() : ''

      // 4. Compute dynamic naming convention (e.g., photo-0003-0008-0001-001)
      currentMediaCount += 1
      const mediaIndexStr = String(currentMediaCount).padStart(4, '0')
      const versionIndexStr = '001' // Assume new files are v1 unless explicitly versioning via UI
      const prefix = file.mimeType.startsWith('video') ? 'video' : 'photo'

      const generatedName = `${prefix}-${orgIndexStr}-${projectIndexStr}-${mediaIndexStr}-${versionIndexStr}`
      const newFilename = `${generatedName}${ext}`

      const objectKey = `upload/${orgId}/${projectKey}/${generatedName}${ext}`

      signing.push({ key: objectKey, mimeType: file.mimeType })
      uploadsResponse.push({
        filename: newFilename,
        uploadId,
        uploadUrl: '',
        key: objectKey,
      })

      initialStatusList.push({
        uploadId,
        filename: newFilename, // Save with the new naming convention
        status: 'pending',
        progressPercent: 0,
        mediaId: null,
        error: null,
      })
    }

    // MMedia signs the PUT URLs: this service never writes to the drive bucket.
    const urls = await mmediaPresign(signing)
    for (const upload of uploadsResponse) {
      upload.uploadUrl = urls.get(upload.key!) ?? ''
      delete upload.key
    }

    // Reverse index so the webhook can find a batch from the filename alone.
    const uploadFileStorage = useStorage('data:upload-file')
    await Promise.all(initialStatusList.map(({ uploadId, filename }) => uploadFileStorage.setItem(filename.replace(/\.[^.]+$/, ''), { batchId, uploadId })))

    await uploadMetaStorage.setItem(batchId, {
      projectId,
      // The processor cannot know who uploaded; the verified member name is recorded here instead.
      uploadedBy: getAuth(event).name,
      uploads: initialStatusList,
    })

    return { batchId, uploads: uploadsResponse }
  } catch (error: any) {
    console.error('API /media/uploads POST Error:', error)

    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
