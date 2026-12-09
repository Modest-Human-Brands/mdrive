import { defineEventHandler, getValidatedQuery, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { z } from 'zod'
import type { Resource } from '~/server/types'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import { orgProjectKeys } from '~/server/utils/org-access'
import notionTextStringify from '~/server/utils/notion-text-stringify'
import { released } from '~/server/utils/media-url'
import { mediaSignatureQuery } from '~/server/utils/media-signature'

const querySchema = z.object({
  status: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(100).default(100),
})

export default defineEventHandler(async (event) => {
  try {
    const query = await getValidatedQuery(event, (data) => querySchema.parse(data))
    const { status, search, page, limit } = query
    const offset = (page - 1) * limit

    const mediaStorage = useStorage<Resource<'media'>>(`data:resource:media`)
    const projectStorage = useStorage<Resource<'project'>>(`data:resource:project`)
    const clientStorage = useStorage<Resource<'contact'>>(`data:resource:contact`)

    const [mediaKeys, projectKeys, clientKeys] = await Promise.all([mediaStorage.getKeys(), projectStorage.getKeys(), clientStorage.getKeys()])

    const [rawMedia, rawProjects, rawClients] = await Promise.all([mediaStorage.getItems(mediaKeys), projectStorage.getItems(projectKeys), clientStorage.getItems(clientKeys)])

    // Ownership is applied below through the project keys of the caller's organization.
    function records<T>(items: { key: string; value?: { record?: T } | null }[]): T[] {
      return items.flatMap(({ value }) => (value?.record ? [value.record] : []))
    }

    const ownProjects = await orgProjectKeys(event)
    const projects = records(rawProjects).filter((project) => ownProjects.has(notionNormalizeId(project.id)))
    const medias = records(rawMedia)
    const clients = records(rawClients)

    let mappedProjects = projects.map((p) => {
      const props = p.properties
      const projectSlug = props?.Slug?.formula?.string || p.id

      const projectAssets = medias.filter((asset) => asset.properties?.['Project Slug']?.rollup?.array?.[0]?.formula?.string === projectSlug)

      const photoCount = projectAssets.filter((a) => a.properties?.Type?.select?.name?.toLowerCase() === 'photo').length
      const videoCount = projectAssets.filter((a) => a.properties?.Type?.select?.name?.toLowerCase() === 'video').length

      // Same rule as the project summary and the review check: anything not decided or released is pending.
      const decided = new Set(['plan', 'approved', 'rejected', 'awaiting', 'held', 'release', 'archive'])
      const awaitingReview = projectAssets.filter((a) => !decided.has(a.properties?.Status?.status?.name?.toLowerCase() ?? '')).length

      const clientId = props?.Client?.relation?.[0]?.id
      const projectClient = clients.find((c) => c.id === clientId)

      return {
        id: p.id,
        slug: projectSlug,
        title: notionTextStringify(props?.Name?.title) || 'Untitled Project',
        date: props?.Date?.date?.start || new Date(p.created_time || 0).toISOString(),
        status: props?.Status?.status?.name || 'Draft',
        client: projectClient
          ? {
              name: notionTextStringify(projectClient.properties?.Name?.title) || 'Unknown Client',
              avatar: projectClient.cover?.type === 'external' ? projectClient.cover.external.url : undefined,
            }
          : undefined,
        mediaCount: {
          photo: photoCount,
          video: videoCount,
        },
        awaitingReview,
        previewImages: projectAssets
          .map(({ properties }) => ({
            slug: properties.Slug.formula.string,
            isReleased: released(properties),
          }))
          .filter(({ slug }) => slug)
          // Unreleased media is served only with a signed query, which the web app keeps on the preview URL.
          .map(({ slug, isReleased }) => (isReleased ? slug : `${slug}${mediaSignatureQuery(slug)}`))
          .slice(0, 4),
      }
    })

    if (search) {
      const q = search.toLowerCase()
      mappedProjects = mappedProjects.filter((p) => p.title.toLowerCase().includes(q) || p.client?.name?.toLowerCase().includes(q))
    }

    if (status) {
      mappedProjects = mappedProjects.filter((p) => p.status.toLowerCase() === status.toLowerCase())
    }

    mappedProjects.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

    const totalItems = mappedProjects.length
    const paginatedData = mappedProjects.slice(offset, offset + limit)

    return {
      data: paginatedData,
      totalItems,
      totals: {
        projects: totalItems,
        awaitingReview: mappedProjects.reduce((sum, p) => sum + p.awaitingReview, 0),
      },
    }
  } catch (error: any) {
    console.error('API /projects GET Error:', error)
    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
