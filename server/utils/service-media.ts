import { useRuntimeConfig } from 'nitro/runtime-config'

import type { Resource } from '~/server/types'
import { released } from '~/server/utils/media-url'
import notionTextStringify from '~/server/utils/notion-text-stringify'

type MediaRecord = Resource<'media'>['record']

export type ServiceMediaKind = 'image' | 'video'

/** Rendition the stable public path serves when it names no transform arguments (same defaults as `media-url.ts`). */
export const DEFAULT_ARGS: Record<ServiceMediaKind, string> = {
  image: 's_810x1080',
  video: 's_1280x720',
}

/** Pixel height of the short side for each Resolution bucket in Notion. */
const SHORT_SIDE: Record<string, number> = {
  '4320p': 4320,
  '2160p': 2160,
  '1440p': 1440,
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
}

export const mediaKindOf = (properties: MediaRecord['properties']): ServiceMediaKind => (properties.Type?.select?.name?.toLowerCase() === 'video' ? 'video' : 'image')

/** The stable public path of a released media: no arguments, no `exp`/`sig`, no version. */
export const publicMediaPath = (kind: ServiceMediaKind, slug: string) => `/media/${kind}/${slug}`

/**
 * Splits what follows `/media/<kind>/` into transform arguments and media id. `<args>/<id>` is the form the web apps
 * use; a bare `<id>` is the stable public path and gets the default rendition.
 */
export function splitMediaRest(kind: string, rest: string) {
  const parts = rest.split('/').filter(Boolean)
  const rawMediaId = parts.at(-1) ?? ''
  const rawArgs = parts.length > 1 ? parts[0]! : ((DEFAULT_ARGS as Record<string, string>)[kind] ?? '')
  return { rawArgs, rawMediaId, canonicalRest: `${rawArgs}/${rawMediaId}` }
}

/**
 * Width and height from the Notion Resolution (short side, bucketed) and Aspect ratio (nearest standard ratio). They are
 * a layout hint to reserve space, not the exact pixels of the file. Null when either fact is unknown.
 */
export function dimensionsOf(properties: MediaRecord['properties']): { width: number; height: number } | null {
  const short = SHORT_SIDE[properties.Resolution?.select?.name ?? '']
  const [w, h] = (properties['Aspect ratio']?.select?.name ?? '').split(':').map(Number)
  if (!short || !w || !h) return null
  return w >= h ? { width: Math.round((short * w) / h), height: short } : { width: short, height: Math.round((short * h) / w) }
}

function altOf(properties: Record<string, any>) {
  const text = properties.Description?.rich_text
  return Array.isArray(text) && text.length > 0 ? notionTextStringify(text) || null : null
}

const mimeOf = (name: string, kind: ServiceMediaKind) => {
  const ext = name.split('.').at(-1)?.toLowerCase()
  const known: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    avif: 'image/avif',
    gif: 'image/gif',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
  }
  return (ext && known[ext]) || (kind === 'video' ? 'video/mp4' : 'image/jpeg')
}

/**
 * What MWap may store about a media. `released` is the Notion status; the caller decides whether an unreleased item may
 * be shown at all. The path never carries a signature.
 */
export function toServiceMedia(record: MediaRecord) {
  const { properties } = record
  const slug = properties.Slug.formula.string
  const kind = mediaKindOf(properties)
  const filename = notionTextStringify(properties.Name.title)
  const dims = dimensionsOf(properties)
  const duration = (properties as Record<string, any>).Duration?.number as number | null | undefined

  return {
    id: record.id,
    slug,
    kind,
    path: publicMediaPath(kind, slug),
    mime: mimeOf(filename, kind),
    width: dims?.width ?? null,
    height: dims?.height ?? null,
    ...(kind === 'video' ? { duration: duration ?? null } : {}),
    title: filename.replace(/\.[^.]+$/, '') || null,
    alt: altOf(properties),
    updatedAt: record.last_edited_time,
  }
}

/** The released items of a list of media records; everything else is dropped. */
export const releasedServiceMedia = (records: MediaRecord[]) => records.filter((r) => released(r.properties)).map((r) => toServiceMedia(r))

/** Absolute, signed URL for the editor preview of any media, released or not. Never store this. */
export function previewUrl(slug: string, kind: ServiceMediaKind, query: string) {
  const origin = useRuntimeConfig().public.mediaUrl.replace(/\/$/, '')
  return `${origin}/media/${kind}/${DEFAULT_ARGS[kind]}/${slug}${query}`
}
