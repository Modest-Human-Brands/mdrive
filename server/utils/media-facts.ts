/* eslint-disable unicorn/no-array-reduce */

/** Turns 1.5, "1.5" or "3:2" into a width/height number, or null. */
function parseAspectRatio(value: unknown): number | null {
  if (typeof value === 'number') return value > 0 ? value : null
  if (typeof value !== 'string') return null

  const [w, h] = value.split(':').map(Number)
  if (h === undefined) return w > 0 ? w : null
  return w > 0 && h > 0 ? w / h : null
}

const STANDARD_RATIOS = [
  { name: '16:9', val: 16 / 9 },
  { name: '3:2', val: 3 / 2 },
  { name: '4:3', val: 4 / 3 },
  { name: '1:1', val: 1 },
  { name: '3:4', val: 3 / 4 },
  { name: '2:3', val: 2 / 3 },
  { name: '9:16', val: 9 / 16 },
]

const STANDARD_RESOLUTIONS = [
  { name: '4320p', val: 4320 },
  { name: '2160p', val: 2160 },
  { name: '1440p', val: 1440 },
  { name: '1080p', val: 1080 },
  { name: '720p', val: 720 },
]

/**
 * Notion properties for the file facts MMedia reports (type, ratio, resolution, size, duration, uploader, EXIF).
 * Each fact is optional; `uploadedBy` is the verified member who created the upload and wins over the processor.
 */
export default function mediaFacts(meta: any, uploadedBy?: string | null): Record<string, any> {
  const properties: Record<string, any> = {
    Type: { select: { name: meta.kind === 'video' ? 'Video' : 'Photo' } },
  }

  const format = meta.format ?? {}
  const width = Number(format.width)
  const height = Number(format.height)
  const hasSize = width > 0 && height > 0

  // Width and height win; otherwise use the processor's aspectRatio (number or "w:h").
  const ratio = hasSize ? width / height : parseAspectRatio(format.aspectRatio)

  if (ratio) {
    const closest = STANDARD_RATIOS.reduce((prev, curr) => (Math.abs(curr.val - ratio) < Math.abs(prev.val - ratio) ? curr : prev))
    properties['Aspect ratio'] = { select: { name: closest.name } }
  }

  // Without real dimensions there is no honest resolution, so leave it unset.
  if (hasSize) {
    const shortSide = Math.min(width, height)
    const closest = STANDARD_RESOLUTIONS.reduce((prev, curr) => (Math.abs(curr.val - shortSide) < Math.abs(prev.val - shortSide) ? curr : prev))
    properties.Resolution = { select: { name: closest.name } }
  }

  const sizeBytes = Number(meta.sizeBytes ?? format.size)
  if (Number.isFinite(sizeBytes) && sizeBytes > 0) properties.Size = { number: sizeBytes }

  const durationSec = Number(meta.durationSec ?? format.duration)
  if (Number.isFinite(durationSec) && durationSec > 0) properties.Duration = { number: durationSec }

  const uploader = [uploadedBy, meta.uploadedBy].find((v) => typeof v === 'string' && v.trim())
  if (uploader)
    properties['Uploaded By'] = {
      rich_text: [{ text: { content: uploader.trim().slice(0, 200) } }],
    }

  // MMedia sends `exif`; older senders put the same keys at the top level.
  const exifSource = meta.exif && typeof meta.exif === 'object' ? meta.exif : meta
  const { camera, lens, shutter, iso, colorProfile } = exifSource
  const rawLocation = exifSource.location ?? format.location
  // MMedia sends GPS as {lat, lng}; the Location text is only a place name, the coordinates go to `gps`.
  const hasGps = rawLocation && typeof rawLocation === 'object' && Number.isFinite(rawLocation.lat) && Number.isFinite(rawLocation.lng)
  const gps = hasGps
    ? {
        lat: Number(Number(rawLocation.lat).toFixed(5)),
        lng: Number(Number(rawLocation.lng).toFixed(5)),
      }
    : undefined
  const location = typeof rawLocation === 'string' ? rawLocation : undefined

  // Technical facts for the "More" row: video codec, bit depth and frame rate.
  const codec = typeof meta.stream?.codecName === 'string' && meta.stream.codecName ? meta.stream.codecName : undefined
  const bitDepth = format.bitDepth !== undefined && format.bitDepth !== null && format.bitDepth !== '' ? String(format.bitDepth) : undefined
  const fps = Number(meta.stream?.frameRate)
  const frameRate = Number.isFinite(fps) && fps > 0 ? Math.round(fps * 100) / 100 : undefined

  const exif = {
    camera,
    lens,
    shutter,
    iso,
    colorProfile,
    location,
    gps,
    codec,
    bitDepth,
    frameRate,
  }
  if (Object.values(exif).some((v) => v !== undefined && v !== null && v !== '')) {
    const exifJson = JSON.stringify(exif)
    // A Notion text chunk holds 2000 characters; the fixed keys stay well under that.
    if (exifJson.length <= 2000) properties.EXIF = { rich_text: [{ text: { content: exifJson } }] }
  }

  return properties
}
