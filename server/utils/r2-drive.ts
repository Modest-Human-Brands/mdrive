import { AwsClient } from 'aws4fetch'
import { useRuntimeConfig } from 'nitro/runtime-config'

/* type R2Config = {
  accessKeyId: string
  secretAccessKey: string
  endpoint: string
  bucket: string
  region?: string // for R2: 'auto'
} */

const r2DriveClientSingleton = () => {
  const { driveR2AccessKeyId, driveR2SecretAccessKey, driveR2Region } = useRuntimeConfig().private
  return new AwsClient({
    accessKeyId: driveR2AccessKeyId,
    secretAccessKey: driveR2SecretAccessKey,
    service: 's3',
    region: driveR2Region || 'auto',
  })
}

const globalForR2 = globalThis as unknown as {
  r2DriveGlobal?: ReturnType<typeof r2DriveClientSingleton>
}

const r2Drive = globalForR2.r2DriveGlobal ?? r2DriveClientSingleton()

export default r2Drive

if (process.env.NODE_ENV !== 'production') globalForR2.r2DriveGlobal = r2Drive
