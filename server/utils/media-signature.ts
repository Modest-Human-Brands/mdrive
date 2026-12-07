import { createHmac, timingSafeEqual } from 'node:crypto'
import { useRuntimeConfig } from 'nitro/runtime-config'

/** How long a signed `/media` URL stays valid. The web app refetches lists often, so a few hours is plenty. */
export const MEDIA_SIGNATURE_TTL_SECONDS = 6 * 60 * 60

function sign(slug: string, exp: number) {
  const key = useRuntimeConfig().private.serverValidationKey
  return createHmac('sha256', key).update(`${slug}|${exp}`).digest('base64url')
}

/**
 * `?exp=<unix seconds>&sig=<hmac>` for a media that is not released yet. It covers only the slug, so the web app can
 * still swap the transform arguments (quality, export format) in the path and keep the query.
 */
export function mediaSignatureQuery(slug: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + MEDIA_SIGNATURE_TTL_SECONDS
  return `?exp=${exp}&sig=${sign(slug, exp)}`
}

export function verifyMediaSignature(slug: string, exp: unknown, sig: unknown, now = Date.now()) {
  const key = useRuntimeConfig().private.serverValidationKey
  if (!key || typeof sig !== 'string') return false
  const expires = Number(exp)
  if (!Number.isInteger(expires) || expires * 1000 < now) return false

  const given = Buffer.from(sig)
  const wanted = Buffer.from(sign(slug, expires))
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}
