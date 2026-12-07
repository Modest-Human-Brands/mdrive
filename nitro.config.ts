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
  routeRules: {
    '/media/**': { cors: true },
  },
  // Values are filled at runtime from NITRO_PUBLIC_* / NITRO_PRIVATE_* (key camelCase -> SNAKE_CASE), e.g.
  // private.serverValidationKey <- NITRO_PRIVATE_SERVER_VALIDATION_KEY. Do not read process.env here: it is baked in at build time.
  runtimeConfig: {
    app: {
      version: '',
      buildTime: '',
    },
    public: {
      mediaUrl: '',
    },
    private: {
      notionDbId: '',
      syncIntervalSeconds: '',
      mmediaUrl: '',
      mmediaApiKey: '',
      mconnectUrl: '',
      mediaRedirectUrl: '',
      serverValidationKey: '',
      cdnR2AccessKeyId: '',
      cdnR2SecretAccessKey: '',
      cdnR2Endpoint: '',
      cdnR2Bucket: '',
      cdnR2Region: '',
      cdnR2PublicUrl: '',
      driveApiToken: '',
      drivePublicUrl: '',
      driveR2AccessKeyId: '',
      driveR2SecretAccessKey: '',
      driveR2Endpoint: '',
      driveR2Bucket: '',
      driveR2Region: '',
      driveR2PublicUrl: '',
    },
  },
})
