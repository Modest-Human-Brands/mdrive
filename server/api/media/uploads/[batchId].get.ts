import { defineEventHandler, getValidatedRouterParams, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'
import { assertProjectAccess } from '~/server/utils/org-access'

const pathParamsSchema = z.object({ batchId: z.string() })

export default defineEventHandler(async (event) => {
  try {
    const { batchId } = await getValidatedRouterParams(event, pathParamsSchema)

    if (!batchId) {
      throw new HTTPError({
        statusCode: 400,
        statusMessage: 'Missing batchId parameter',
      })
    }

    const uploadMetaStorage = useStorage('data:upload')
    const batchData = await uploadMetaStorage.getItem(batchId)

    if (!batchData) {
      throw new HTTPError({
        statusCode: 404,
        statusMessage: 'Upload batch not found',
      })
    }

    const batch = batchData as {
      projectId: string
      uploads: {
        uploadId: string
        filename: string
        status: string
        progressPercent: number
        mediaId: string | null
        error: string | null
      }[]
    }
    await assertProjectAccess(event, batch.projectId)

    // Only what the client needs: stored metadata, notes and the uploader stay on the server.
    return {
      projectId: batch.projectId,
      uploads: batch.uploads.map(({ uploadId, filename, status, progressPercent, mediaId, error }) => ({
        uploadId,
        filename,
        status,
        progressPercent,
        mediaId,
        error,
      })),
    }
  } catch (error: any) {
    console.error('API /media/uploads/[batchId] GET Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || 'Some Unknown Error Found',
    })
  }
})
