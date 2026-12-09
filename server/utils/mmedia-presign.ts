import { HTTPError } from 'nitro/h3'
import mmediaRequest from '~/server/utils/mmedia-request'

/**
 * Signed PUT URLs for `upload/...` keys, issued by MMedia (`POST /upload/presign`).
 * MDrive holds no write access to the drive bucket; MMedia is the one that writes to it.
 */
export default async function mmediaPresign(files: { key: string; mimeType: string }[]): Promise<Map<string, string>> {
  const result = await mmediaRequest<{ uploads: { key: string; uploadUrl: string }[] }>('/upload/presign', { method: 'POST', body: { files }, what: 'Cannot start the upload' })
  if (!result)
    throw new HTTPError({
      statusCode: 502,
      statusMessage: 'Cannot start the upload: MMedia gave no upload URLs',
    })

  return new Map(result.uploads.map((u) => [u.key, u.uploadUrl]))
}
