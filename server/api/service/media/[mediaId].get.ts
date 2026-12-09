import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'

import type { Resource } from '~/server/types'
import isMediaReleased from '~/server/utils/media-release'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { toServiceMedia } from '~/server/utils/service-media'

/**
 * One media for MWap. Answers only for released media; an unreleased one is 404 here, so a published site cannot learn
 * its path. Use `/preview` (editor only) for unreleased media.
 */
export default defineEventHandler(async (event) => {
  const mediaId = notionNormalizeId(getRouterParam(event, 'mediaId')!.toString())
  const media = (await useStorage<Resource<'media'>>('data:resource:media').getItem(mediaId))?.record

  if (!media || !(await isMediaReleased(media.properties.Slug.formula.string))) {
    throw new HTTPError({ statusCode: 404, statusMessage: 'Released media not found' })
  }

  event.res.headers.set('cache-control', 'private, no-cache')
  return toServiceMedia(media)
})
