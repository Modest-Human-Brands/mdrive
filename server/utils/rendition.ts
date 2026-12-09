import { createHmac } from 'node:crypto'
import path from 'node:path'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'

import mmediaTransform, { mmediaTransformStatus } from '~/server/utils/mmedia-transform'

export type RenditionState = 'processing' | 'ready' | 'failed'

export interface Rendition {
  state: RenditionState
  /** Epoch ms of the last change; a `processing` entry older than STALE_MS is treated as lost (the work was dropped). */
  at: number
  /** Key of the DASH manifest in the CDN bucket; its segments sit beside it. */
  manifest: string
  /** MMedia's job for this media while it is processing */
  jobId?: string
  /** Percent done (0 to 100) and seconds left, as last reported by MMedia */
  progress?: number
  etaSec?: number
  error?: string
}

const STALE_MS = 15 * 60_000
const store = () => useStorage<Rendition>('data:rendition')

/** Starts of this process, so one media is never transformed twice at once. */
const running = new Set<string>()

/** MMedia publishes the manifest after every segment, so finding it means the video is complete. */
const hasManifest = (key: string) => useStorage('cdnR2').hasItem(key)

/**
 * Folder of a media's DASH files on the CDN. The secret part is an HMAC of the slug that only this service can compute:
 * the address never changes (so the CDN caches it for good) yet cannot be guessed for a media that is not released.
 * It is handed out only after the usual access check.
 */
export function renditionFolder(slug: string) {
  const secret = createHmac('sha256', String(useRuntimeConfig().private.serverValidationKey)).update(`rendition|${slug}`).digest('hex').slice(0, 24)
  return `cache/video/${slug}-${secret}`
}

/** Where MMedia puts the manifest: `<cacheKey>/<file name without extension>.mpd`. */
export const manifestKey = (cacheKey: string, mediaOriginId: string) => `${cacheKey}/${path.basename(mediaOriginId, path.extname(mediaOriginId))}.mpd`

/**
 * Public address of a published file. The CDN bucket's own address (CDN_R2_BUCKET_URL) comes first: DASH segments must
 * come straight from the CDN. MEDIA_REDIRECT_URL is the media service, which would proxy every segment (slow, jerky);
 * it is only a last resort when no CDN address is set.
 */
export function cdnUrl(key: string) {
  const { mediaRedirectUrl, cdnR2PublicUrl } = useRuntimeConfig().private
  if (!cdnR2PublicUrl) console.warn('[rendition] CDN_R2_BUCKET_URL is not set: video segments are served through the media service')
  return `${String(cdnR2PublicUrl || mediaRedirectUrl).replace(/\/+$/, '')}/${key}`
}

export async function getRendition(slug: string): Promise<Rendition | undefined> {
  const entry = await store().getItem(slug)
  if (!entry) return undefined
  if (entry.state !== 'processing') return entry

  // The manifest is published last, so finding it means the video is complete whatever the job says.
  if (await hasManifest(entry.manifest)) {
    const ready: Rendition = { state: 'ready', at: Date.now(), manifest: entry.manifest }
    await store().setItem(slug, ready)
    return ready
  }

  if (entry.jobId) {
    let job
    try {
      job = await mmediaTransformStatus(entry.jobId)
    } catch {
      return entry // MMedia is unreachable for now: keep what we know
    }
    if (!job) {
      // MMedia forgot the job (a restart): nothing is working on it any more
      const failed: Rendition = {
        state: 'failed',
        at: Date.now(),
        manifest: entry.manifest,
        error: 'The optimiser lost this job. Try again.',
      }
      await store().setItem(slug, failed)
      return failed
    }
    if (job.status === 'error') {
      const failed: Rendition = {
        state: 'failed',
        at: Date.now(),
        manifest: entry.manifest,
        error: job.error || 'Optimising failed',
      }
      await store().setItem(slug, failed)
      return failed
    }
    if (job.status === 'done') {
      const ready: Rendition = { state: 'ready', at: Date.now(), manifest: entry.manifest }
      await store().setItem(slug, ready)
      return ready
    }
    const next: Rendition = {
      ...entry,
      progress: job.progress ?? entry.progress,
      etaSec: job.etaSec,
    }
    await store().setItem(slug, next)
    return next
  }

  return !running.has(slug) && Date.now() - entry.at > STALE_MS ? undefined : entry
}

/**
 * Asks MMedia for the DASH version of a video without waiting for it: the caller plays the original meanwhile. A media
 * that is already processing or ready is left alone, so a viewer polling the stream does not start it again.
 */
export async function startRendition(slug: string, task: { cacheKey: string; mediaOriginId: string; modifiers: Record<string, string> }) {
  const manifest = manifestKey(task.cacheKey, task.mediaOriginId)
  const current = await getRendition(slug)
  if (running.has(slug) || current?.state === 'ready' || (current?.state === 'processing' && Date.now() - current.at <= STALE_MS)) return

  if (await hasManifest(manifest)) {
    await store().setItem(slug, { state: 'ready', at: Date.now(), manifest })
    return
  }

  running.add(slug)
  await store().setItem(slug, { state: 'processing', at: Date.now(), manifest, progress: 0 })

  try {
    // MMedia answers at once with a job id; getRendition follows the job from there.
    const { jobId } = await mmediaTransform({
      taskType: 'transform:video',
      payload: task,
      wait: false,
    })
    if (!jobId) throw new Error('MMedia gave no job id')
    await store().setItem(slug, {
      state: 'processing',
      at: Date.now(),
      manifest,
      jobId,
      progress: 0,
    })
  } catch (error: any) {
    await store().setItem(slug, {
      state: 'failed',
      at: Date.now(),
      manifest,
      error: error?.statusMessage || error?.message || 'Transform failed',
    })
  } finally {
    running.delete(slug)
  }
}

/** Marks a media for a fresh attempt (the viewer's Retry). */
export async function forgetRendition(slug: string) {
  running.delete(slug)
  await store().removeItem(slug)
}
