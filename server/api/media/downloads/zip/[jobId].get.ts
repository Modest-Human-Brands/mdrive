import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'

import { getAuth } from '~/server/utils/org-access'
import r2Drive from '~/server/utils/r2-drive'
import r2GetPresignedDownloadUrl from '~/server/utils/r2-get-presigned-download-url'
import { ZIP_LINK_SECONDS, zipJobStorage, zipStatus } from '~/server/utils/zip-jobs'

/** State of a zip job, read from MMedia. When ready, includes a fresh presigned download link. */
export default defineEventHandler(async (event) => {
  try {
    const jobId = getRouterParam(event, 'jobId')!.toString()
    const job = await zipJobStorage().getItem(jobId)

    // Jobs of other organizations or other users look the same as unknown ones.
    const auth = getAuth(event)
    if (!job || job.orgSlug !== auth.orgSlug || job.userId !== auth.memberId) {
      throw new HTTPError({ statusCode: 404, statusMessage: 'Zip job not found' })
    }

    const remote = await zipStatus(jobId)
    if (!remote) {
      throw new HTTPError({
        statusCode: 410,
        statusMessage: 'This zip has expired. Build it again.',
      })
    }

    if (remote.state === 'ready' && remote.key) {
      const { driveR2Endpoint, driveR2Bucket } = useRuntimeConfig().private
      const url = await r2GetPresignedDownloadUrl(r2Drive, `${driveR2Endpoint}/${driveR2Bucket}`, remote.key, ZIP_LINK_SECONDS)

      return {
        jobId,
        state: remote.state,
        fileCount: remote.fileCount,
        bytes: remote.bytes,
        url,
        expiresIn: ZIP_LINK_SECONDS,
        availableUntil: remote.availableUntil,
      }
    }

    return {
      jobId,
      state: remote.state,
      fileCount: job.fileCount,
      ...(remote.state === 'failed' ? { error: 'The zip could not be built. Try again.' } : {}),
    }
  } catch (error: any) {
    console.error('API /media/downloads/zip/[jobId] GET Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
