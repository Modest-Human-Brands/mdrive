import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'

import type { Resource } from '~/server/types'
import { assertMediaAccess } from '~/server/utils/org-access'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { forgetRendition } from '~/server/utils/rendition'

/** Forgets a failed attempt so the next play starts the optimisation again (the viewer's Retry). */
export default defineEventHandler(async (event) => {
  try {
    const mediaId = notionNormalizeId(getRouterParam(event, 'mediaId')!.toString())

    await assertMediaAccess(event, [mediaId])

    const media = (await useStorage<Resource<'media'>>('data:resource:media').getItem(mediaId))?.record
    if (!media) throw new HTTPError({ statusCode: 404, statusMessage: 'Media not found' })

    await forgetRendition(media.properties.Slug.formula.string)
    event.res.status = 204
    return null
  } catch (error: any) {
    console.error('API /media/[mediaId]/rendition DELETE Error:', error)
    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
