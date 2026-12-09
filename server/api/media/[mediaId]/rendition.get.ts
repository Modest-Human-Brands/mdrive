import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'

import type { Resource } from '~/server/types'
import { assertMediaAccess } from '~/server/utils/org-access'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { cdnUrl, getRendition } from '~/server/utils/rendition'

/** Whether the DASH version of a video is `processing`, `ready` or `failed`; `none` until someone plays it. Ready carries the manifest URL. */
export default defineEventHandler(async (event) => {
  try {
    const mediaId = notionNormalizeId(getRouterParam(event, 'mediaId')!.toString())

    await assertMediaAccess(event, [mediaId])

    const media = (await useStorage<Resource<'media'>>('data:resource:media').getItem(mediaId))?.record
    if (!media) throw new HTTPError({ statusCode: 404, statusMessage: 'Media not found' })

    const slug = media.properties.Slug.formula.string
    const rendition = await getRendition(slug)

    return {
      state: rendition?.state ?? 'none',
      ...(rendition?.state === 'ready' ? { manifestUrl: cdnUrl(rendition.manifest) } : {}),
      ...(rendition?.state === 'processing'
        ? {
            progress: rendition.progress ?? 0,
            ...(rendition.etaSec === undefined ? {} : { etaSec: rendition.etaSec }),
          }
        : {}),
      ...(rendition?.error ? { error: rendition.error } : {}),
    }
  } catch (error: any) {
    console.error('API /media/[mediaId]/rendition GET Error:', error)
    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
