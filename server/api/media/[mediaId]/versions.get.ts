import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'

import { cachedMedia, currentVersionRow, versionRows } from '~/server/utils/media-versions'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { assertMediaAccess, getAuth } from '~/server/utils/org-access'
import r2Drive from '~/server/utils/r2-drive'
import r2GetPresignedDownloadUrl from '~/server/utils/r2-get-presigned-download-url'

const EXPIRES_IN = 3600

/** Every version of a file, newest first, each with a presigned download URL. The newest is the one the media shows. */
export default defineEventHandler(async (event) => {
  try {
    const mediaId = notionNormalizeId(getRouterParam(event, 'mediaId')!.toString())
    await assertMediaAccess(event, [mediaId])

    const media = await cachedMedia(mediaId)
    const rows = await versionRows(media.id)

    // The version the page shows now may have no row yet (files uploaded before versions existed).
    const current = currentVersionRow(media)
    const all = rows.some((r) => r.version === current.version) ? rows : [...rows, current].sort((a, b) => a.version - b.version)

    const projectKey = notionNormalizeId(media.properties.Project?.relation?.[0]?.id ?? '')
    const { orgSlug } = getAuth(event)
    const { driveR2Endpoint, driveR2Bucket } = useRuntimeConfig().private

    const items = await Promise.all(
      all.map(async (row) => ({
        version: row.version,
        // The first version is the page's creation; later ones are the row's own time.
        uploadedAt: row.version === 1 ? (media.created_time as unknown as string) : row.createdTime,
        uploadedBy: row.uploadedBy,
        note: row.note,
        filename: row.filename,
        sizeBytes: row.sizeBytes,
        current: row.version === current.version,
        url: await r2GetPresignedDownloadUrl(r2Drive, `${driveR2Endpoint}/${driveR2Bucket}`, `processed/${orgSlug}/${projectKey}/${row.filename}`, EXPIRES_IN),
      }))
    )

    return { mediaId: media.id, expiresIn: EXPIRES_IN, versions: items.reverse() }
  } catch (error: any) {
    console.error('API /media/[mediaId]/versions GET Error:', error)

    throw new HTTPError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: error.statusMessage || error.message || 'Internal Server Error',
    })
  }
})
