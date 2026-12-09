import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'

import type { Resource } from '~/server/types'
import isMediaReleased from '~/server/utils/media-release'
import { mediaSignatureQuery, MEDIA_SIGNATURE_TTL_SECONDS } from '~/server/utils/media-signature'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { previewUrl, toServiceMedia } from '~/server/utils/service-media'

/**
 * EDITOR PREVIEW ONLY. A signed, expiring URL for any media, released or not. It answers `private, no-store` at /media
 * and expires, so it must never be saved in site data or reach a published page; the publish path is `../[mediaId]`.
 */
export default defineEventHandler(async (event) => {
  const mediaId = notionNormalizeId(getRouterParam(event, 'mediaId')!.toString())
  const media = (await useStorage<Resource<'media'>>('data:resource:media').getItem(mediaId))?.record
  if (!media) throw new HTTPError({ statusCode: 404, statusMessage: 'Media not found' })

  const item = toServiceMedia(media)
  event.res.headers.set('cache-control', 'no-store')
  return {
    ...item,
    released: (await isMediaReleased(item.slug)) === true,
    previewUrl: previewUrl(item.slug, item.kind, mediaSignatureQuery(item.slug)),
    expiresInSeconds: MEDIA_SIGNATURE_TTL_SECONDS,
  }
})
