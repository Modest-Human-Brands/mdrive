import { definePlugin } from 'nitro'
import { useRuntimeConfig } from 'nitro/runtime-config'

/**
 * `nitro.config.ts` inlines the documented `NITRO_MDRIVE_*` variables when the image is built, but Nitro only
 * maps `NITRO_<KEY>` at runtime. Without this, a container started with the documented names boots with an
 * empty config. Runs first (file name), before the other plugins read the config.
 */
const PRIVATE = {
  notionDbId: 'NOTION_DB_ID',
  syncIntervalSeconds: 'SYNC_INTERVAL_SECONDS',
  mmediaUrl: 'MMEDIA_URL',
  mmediaApiKey: 'MMEDIA_API_KEY',
  mconnectUrl: 'MCONNECT_URL',
  mediaRedirectUrl: 'MEDIA_REDIRECT_URL',
  serverValidationKey: 'SERVER_VALIDATION_KEY',
  wapApiKey: 'WAP_API_KEY',
  steganographyKey: 'STEGANOGRAPHY_KEY',
  cdnR2AccessKeyId: 'CDN_R2_ACCESS_KEY_ID',
  cdnR2SecretAccessKey: 'CDN_R2_SECRET_ACCESS_KEY',
  cdnR2Endpoint: 'CDN_R2_ENDPOINT',
  cdnR2Bucket: 'CDN_R2_BUCKET',
  cdnR2Region: 'CDN_R2_REGION',
  cdnR2PublicUrl: 'CDN_R2_BUCKET_URL',
  driveApiToken: 'DRIVE_R2_API_TOKEN',
  driveR2AccessKeyId: 'DRIVE_R2_ACCESS_KEY_ID',
  driveR2SecretAccessKey: 'DRIVE_R2_SECRET_ACCESS_KEY',
  driveR2Endpoint: 'DRIVE_R2_ENDPOINT',
  driveR2Bucket: 'DRIVE_R2_BUCKET',
  driveR2Region: 'DRIVE_R2_REGION',
  driveR2PublicUrl: 'DRIVE_R2_BUCKET_URL',
} as const

export default definePlugin(() => {
  const config = useRuntimeConfig() as { public: Record<string, string>; private: Record<string, string> }

  for (const [key, name] of Object.entries(PRIVATE)) {
    // The app-specific name wins over any generic NITRO_PRIVATE_* one: in a shared stack env file the generic
    // name belongs to other services and would otherwise silently replace this app's value.
    const value = process.env[`NITRO_MDRIVE_PRIVATE_${name}`]
    if (value) config.private[key] = value
  }

  // Shared, unscoped Notion database map (the app-specific name above still wins).
  if (process.env.NOTION_DB_ID && !process.env.NITRO_MDRIVE_PRIVATE_NOTION_DB_ID) config.private.notionDbId = process.env.NOTION_DB_ID

  const mediaUrl = process.env.NITRO_MDRIVE_PUBLIC_MEDIA_URL
  if (mediaUrl) config.public.mediaUrl = mediaUrl
})
