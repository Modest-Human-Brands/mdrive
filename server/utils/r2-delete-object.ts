import type { AwsClient } from 'aws4fetch'

/** Deletes one object. A missing object counts as deleted. */
export default async function (client: AwsClient, endpoint: string, bucket: string, objectKey: string) {
  const res = await client.fetch(`${endpoint}/${bucket}/${objectKey}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to delete ${objectKey}: ${res.status} ${res.statusText}`)
  }
}
