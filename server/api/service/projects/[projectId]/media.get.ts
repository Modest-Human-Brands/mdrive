import { defineEventHandler, getRouterParam, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'

import type { Resource } from '~/server/types'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { releasedServiceMedia } from '~/server/utils/service-media'

/**
 * MWap's read of a project's published media (service key). Only status Release is returned, with its stable public
 * path (`/media/<kind>/<slug>`, no signature). Reads the synced cache like the user routes do.
 */
export default defineEventHandler(async (event) => {
  const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString())

  const project = (await useStorage<Resource<'project'>>('data:resource:project').getItem(projectId))?.record
  if (!project) throw new HTTPError({ statusCode: 404, statusMessage: 'Project not found' })

  const storage = useStorage<Resource<'media'>>('data:resource:media')
  const records = (await storage.getItems(await storage.getKeys())).flatMap(({ value }) => value?.record || [])
  const slug = project.properties.Slug.formula.string
  const mine = records.filter(({ properties }) => properties['Project Slug']?.rollup?.array[0]?.formula?.string === slug)

  event.res.headers.set('cache-control', 'private, no-cache')
  const data = releasedServiceMedia(mine).sort((a, b) => a.slug.localeCompare(b.slug))
  return { data, totalItems: data.length }
})
