import { defineEventHandler, getRouterParam, getValidatedQuery, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'
import type { Resource } from '~/server/types'
import mediaUrl, { mediaVideoUrl, released } from '~/server/utils/media-url'
import mediaMeta from '~/server/utils/media-meta'
import { assertProjectAccess } from '~/server/utils/org-access'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import notionTextStringify from '~/server/utils/notion-text-stringify'

const querySchema = z.object({
  // One status or a comma-separated list ('awaiting,held')
  status: z
    .string()
    .transform((value) => value.split(',').map((s) => s.trim()))
    .pipe(z.array(z.enum(['plan', 'pending', 'approved', 'rejected', 'awaiting', 'held', 'release', 'archive'])).min(1))
    .optional(),
  sort: z.enum(['date_desc', 'date_asc']).default('date_desc'),
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(100).default(24),
})

const statusMap = {
  plan: 'Plan',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  awaiting: 'Awaiting',
  held: 'Held',
  release: 'Release',
  archive: 'Archive',
}

export default defineEventHandler(async (event) => {
  try {
    const projectId = notionNormalizeId(getRouterParam(event, 'projectId')!.toString().replace(/,$/, ''))

    await assertProjectAccess(event, projectId)

    const query = await getValidatedQuery(event, (data) => querySchema.parse(data))
    const { status, sort, page, limit } = query
    const offset = (page - 1) * limit

    const mediaStorage = useStorage<Resource<'media'>>(`data:resource:media`)
    const projectStorage = useStorage<Resource<'project'>>(`data:resource:project`)

    const project = await projectStorage.getItem(projectId)

    if (!project) {
      throw new HTTPError({ statusCode: 404, statusMessage: 'Project not found' })
    }

    const mediaKeys = await mediaStorage.getKeys()
    const allMedia = (await mediaStorage.getItems(mediaKeys)).flatMap(({ value }) => value?.record || [])

    let projectMedia = allMedia.filter(({ properties }) => properties['Project Slug']?.rollup?.array[0]?.formula?.string === project.record.properties.Slug.formula.string)

    if (status) {
      const wanted = new Set(status.map((s) => statusMap[s].toLowerCase()))
      projectMedia = projectMedia.filter((a) => wanted.has(a.properties.Status?.status?.name?.toLowerCase() ?? ''))
    }

    const totalItems = projectMedia.length

    const direction = sort === 'date_asc' ? 1 : -1
    projectMedia.sort((a, b) => direction * (new Date(a.created_time).getTime() - new Date(b.created_time).getTime()))

    const paginatedMedia = projectMedia.slice(offset, offset + limit)

    const formattedData = paginatedMedia.map(({ properties, id, created_time }) => {
      const { exif: _exif, ...meta } = mediaMeta(properties, created_time)

      return {
        id,
        url: mediaUrl(properties.Slug.formula.string, undefined, released(properties)), //cover?.type === 'external' ? cover.external.url : undefined,
        ...(properties.Type?.select?.name?.toLowerCase() === 'video'
          ? {
              videoUrl: mediaVideoUrl(properties.Slug.formula.string, undefined, released(properties)),
            }
          : {}),
        filename: notionTextStringify(properties.Name.title),
        status: properties.Status?.status?.name?.toLowerCase() || 'pending',
        type: properties.Type?.select?.name?.toLowerCase() || 'photo',
        metadata: {
          resolution: properties.Resolution?.select?.name,
          aspectRatio: properties['Aspect ratio']?.select?.name,
        },
        ...meta,
      }
    })

    return {
      data: formattedData,
      totalItems,
    }
  } catch (error: any) {
    console.error('API [projectId]/media GET Error:', error)
    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
