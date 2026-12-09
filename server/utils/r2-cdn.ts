import { AwsClient } from 'aws4fetch'
import { useRuntimeConfig } from 'nitro/runtime-config'

/* type R2Config = {
  accessKeyId: string
  secretAccessKey: string
  endpoint: string
  bucket: string
  region?: string // for R2: 'auto'
} */

const r2CdnClientSingleton = () => {
  const { cdnR2AccessKeyId, cdnR2SecretAccessKey, cdnR2Region } = useRuntimeConfig().private
  return new AwsClient({
    accessKeyId: cdnR2AccessKeyId,
    secretAccessKey: cdnR2SecretAccessKey,
    service: 's3',
    region: cdnR2Region || 'auto',
  })
}

const globalForR2 = globalThis as unknown as {
  r2CdnGlobal?: ReturnType<typeof r2CdnClientSingleton>
}

const r2Cdn = globalForR2.r2CdnGlobal ?? r2CdnClientSingleton()

export default r2Cdn

if (process.env.NODE_ENV !== 'production') globalForR2.r2CdnGlobal = r2Cdn
