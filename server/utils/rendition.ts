import path from 'node:path'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { useStorage } from 'nitro/storage'

import mmediaTransform from '~/server/utils/mmedia-transform'

export type RenditionState = 'processing' | 'ready' | 'failed'

export interface Rendition {
  state: RenditionState
  /** Epoch ms of the last change; a `processing` entry older than STALE_MS is treated as lost (the work was dropped). */
  at: number
  /** Key of the DASH manifest in the CDN bucket; its segments sit beside it. */
  manifest: string
  error?: string
}

const STALE_MS = 15 * 60_000
const store = () => useStorage<Rendition>('data:rendition')

/** Starts of this process, so one media is never transformed twice at once. */
const running = new Set<string>()

/** MMedia publishes the manifest after every segment, so finding it means the video is complete. */
const hasManifest = (key: string) => useStorage('cdnR2').hasItem(key)

/** Where MMedia puts the manifest: `<cacheKey>/<file name without extension>.mpd`. */
export const manifestKey = (cacheKey: string, mediaOriginId: string) => `${cacheKey}/${path.basename(mediaOriginId, path.extname(mediaOriginId))}.mpd`

/** Public address of a published file on the CDN. */
export function cdnUrl(key: string) {
  const { mediaRedirectUrl, cdnR2PublicUrl } = useRuntimeConfig().private
  return `${String(mediaRedirectUrl || cdnR2PublicUrl).replace(/\/+$/, '')}/${key}`
}

export async function getRendition(slug: string): Promise<Rendition | undefined> {
  const entry = await store().getItem(slug)
  if (!entry) return undefined

  if (entry.state === 'processing') {
    // The request to MMedia may have timed out while the job went on: the manifest tells whether it finished.
    if (await hasManifest(entry.manifest)) {
      const ready: Rendition = { state: 'ready', at: Date.now(), manifest: entry.manifest }
      await store().setItem(slug, ready)
      return ready
    }
    if (!running.has(slug) && Date.now() - entry.at > STALE_MS) return undefined
  }
  return entry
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
  await store().setItem(slug, { state: 'processing', at: Date.now(), manifest })

  void mmediaTransform({ taskType: 'transform:video', payload: task })
    .then(() => store().setItem(slug, { state: 'ready', at: Date.now(), manifest }))
    .catch(async (error: { statusMessage?: string; message?: string }) => {
      // MMedia answers 504 when the job outlasts its wait, but the job goes on: stay processing and let the manifest decide.
      if (error?.statusMessage === 'MMedia answered 504') return
      await store().setItem(slug, { state: 'failed', at: Date.now(), manifest, error: error?.statusMessage || error?.message || 'Transform failed' })
    })
    .finally(() => running.delete(slug))
}

/** Marks a media for a fresh attempt (the viewer's Retry). */
export async function forgetRendition(slug: string) {
  running.delete(slug)
  await store().removeItem(slug)
}
