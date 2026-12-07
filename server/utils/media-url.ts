import { useRuntimeConfig } from 'nitro/runtime-config'
import { mediaSignatureQuery } from '~/server/utils/media-signature'

/**
 * Public URL of a transformed image. Uses the configured origin when set (MDrive or the
 * CDN in front of it), otherwise a relative path the web app's `/media` proxy resolves.
 * Media that is not released yet gets a signed, expiring query: `/media` serves it only with that.
 */
export default function mediaUrl(slug: string, args = 's_810x1080', released = false) {
  const origin = useRuntimeConfig().public.mediaUrl.replace(/\/$/, '')
  return `${origin}/media/image/${args}/${slug}${released ? '' : mediaSignatureQuery(slug)}`
}

/** Playable video of a media, through the same `/media` route (which redirects to the CDN). */
export function mediaVideoUrl(slug: string, args = 's_1280x720', released = false) {
  const origin = useRuntimeConfig().public.mediaUrl.replace(/\/$/, '')
  return `${origin}/media/video/${args}/${slug}${released ? '' : mediaSignatureQuery(slug)}`
}

/** A media is published once its Notion status is Release; everything else needs a signed URL. */
export function released(properties: { Status?: { status?: { name?: string } | null } }) {
  return properties.Status?.status?.name?.toLowerCase() === 'release'
}
