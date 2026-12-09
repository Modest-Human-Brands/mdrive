import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'
import { HTTPError } from 'nitro/h3'

import type { NotionDB, NotionMedia, Resource } from '~/server/types'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'
import notionQueryDb from '~/server/utils/notion-query-db'
import notionTextStringify from '~/server/utils/notion-text-stringify'
import resolveExtension from '~/server/utils/resolve-extension'

export type VersionRow = {
  version: number
  filename: string
  uploadedBy: string | null
  note: string | null
  sizeBytes: number | null
  createdTime: string
}

export function notionDbIds() {
  const raw = useRuntimeConfig().private.notionDbId
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as unknown as NotionDB
}

/** The cached media record, or 404. Access is checked by the caller. */
export async function cachedMedia(mediaId: string): Promise<NotionMedia> {
  const media = (await useStorage<Resource<'media'>>('data:resource:media').getItem(notionNormalizeId(mediaId)))?.record
  if (!media) {
    throw new HTTPError({ statusCode: 404, statusMessage: 'Media not found' })
  }
  return media
}

/** Version rows of a media from the Versions database (empty when it is not configured). Read live. */
export async function versionRows(mediaPageId: string): Promise<VersionRow[]> {
  const dbId = notionDbIds().version
  if (!dbId) return []

  const pages = await notionQueryDb<{ created_time: string; properties: Record<string, any> }>(notion, dbId, {
    filter: { property: 'Media', relation: { contains: mediaPageId } },
  })

  const text = (props: Record<string, any>, key: string) => (props[key]?.rich_text?.length ? notionTextStringify(props[key].rich_text) : null)

  return pages
    .map((p) => ({
      version: Number(p.properties.Version?.number ?? 0),
      filename: text(p.properties, 'File Name') ?? '',
      uploadedBy: text(p.properties, 'Uploaded By'),
      note: text(p.properties, 'Note'),
      sizeBytes: (p.properties.Size?.number as number | null | undefined) ?? null,
      createdTime: p.created_time,
    }))
    .filter((r) => r.version > 0 && r.filename)
    .sort((a, b) => a.version - b.version)
}

/** The file the media page shows now, as a version row (used when the Versions database has no row for it). */
export function currentVersionRow(media: NotionMedia): VersionRow {
  const { properties } = media
  const name = notionTextStringify(properties.Name?.title)
  const slug = properties.Slug?.formula?.string ?? name.replace(/\.[^.]+$/, '')
  const uploadedBy = (properties as Record<string, any>)['Uploaded By']?.rich_text
  return {
    version: (properties as Record<string, any>)['Version Index']?.number ?? 1,
    filename: `${slug}.${resolveExtension(properties.Type?.select?.name, name)}`,
    uploadedBy: uploadedBy?.length ? notionTextStringify(uploadedBy) : null,
    note: null,
    sizeBytes: properties.Size?.number ?? null,
    createdTime: media.created_time as unknown as string,
  }
}
