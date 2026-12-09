import { fileURLToPath } from 'node:url'
import { defineConfig } from 'nitro'
import mcp from 'nitro-mcp-toolkit/module'

export default defineConfig({
  modules: [mcp()],
  serverDir: './server',
  alias: {
    '~': fileURLToPath(new URL('.', import.meta.url)),
  },
  compressPublicAssets: true,
  // imports: {},
  experimental: {
    tasks: true,
  },
  scheduledTasks: {
    '10,25,40,55 * * * *': ['sync:resource'],
    '5 * * * *': ['cleanup:zip'],
  },
  storage: {
    fs: {
      driver: 'fs',
      base: './static',
    },
    data: {
      driver: 'fs',
      base: './.data',
    },
    /*  r2: {
       driver: 's3',
       accessKeyId: '',
       secretAccessKey: '',
       endpoint: '',
       bucket: '',
       region: '',
     }, */
  },
  // The web apps call the API from their own origins, so /api answers cross-origin requests; /media also serves
  // images to other sites. The cors rule also answers the OPTIONS preflights itself (204, before the auth middleware).
  routeRules: {
    '/api/**': { cors: true },
    '/media/**': { cors: true },
  },
  // Scoped per the repo convention: NITRO_MDRIVE_(PUBLIC|PRIVATE)_* (shared names such as NOTION_DB_ID stay unprefixed).
  // Read at build time here, and again at runtime by server/plugins/00-env-aliases.ts (Nitro only maps NITRO_<KEY> itself).
  runtimeConfig: {
    app: {
      version: '',
      buildTime: '',
    },
    public: {
      mediaUrl: process.env.NITRO_MDRIVE_PUBLIC_MEDIA_URL || '',
    },
    private: {
      notionDbId: process.env.NITRO_MDRIVE_PRIVATE_NOTION_DB_ID || process.env.NOTION_DB_ID || '',
      syncIntervalSeconds: process.env.NITRO_MDRIVE_PRIVATE_SYNC_INTERVAL_SECONDS || '',
      mmediaUrl: process.env.NITRO_MDRIVE_PRIVATE_MMEDIA_URL || '',
      mmediaApiKey: process.env.NITRO_MDRIVE_PRIVATE_MMEDIA_API_KEY || '',
      mconnectUrl: process.env.NITRO_MDRIVE_PRIVATE_MCONNECT_URL || '',
      mediaRedirectUrl: process.env.NITRO_MDRIVE_PRIVATE_MEDIA_REDIRECT_URL || '',
      serverValidationKey: process.env.NITRO_MDRIVE_PRIVATE_SERVER_VALIDATION_KEY || '',
      wapApiKey: process.env.NITRO_MDRIVE_PRIVATE_WAP_API_KEY || '',
      steganographyKey: process.env.NITRO_MDRIVE_PRIVATE_STEGANOGRAPHY_KEY || '',
      cdnR2AccessKeyId: process.env.NITRO_MDRIVE_PRIVATE_CDN_R2_ACCESS_KEY_ID || '',
      cdnR2SecretAccessKey: process.env.NITRO_MDRIVE_PRIVATE_CDN_R2_SECRET_ACCESS_KEY || '',
      cdnR2Endpoint: process.env.NITRO_MDRIVE_PRIVATE_CDN_R2_ENDPOINT || '',
      cdnR2Bucket: process.env.NITRO_MDRIVE_PRIVATE_CDN_R2_BUCKET || '',
      cdnR2Region: process.env.NITRO_MDRIVE_PRIVATE_CDN_R2_REGION || '',
      cdnR2PublicUrl: process.env.NITRO_MDRIVE_PRIVATE_CDN_R2_BUCKET_URL || '',
      driveApiToken: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_API_TOKEN || '',
      driveR2AccessKeyId: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_ACCESS_KEY_ID || '',
      driveR2SecretAccessKey: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_SECRET_ACCESS_KEY || '',
      driveR2Endpoint: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_ENDPOINT || '',
      driveR2Bucket: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_BUCKET || '',
      driveR2Region: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_REGION || '',
      driveR2PublicUrl: process.env.NITRO_MDRIVE_PRIVATE_DRIVE_R2_BUCKET_URL || '',
    },
  },
})
