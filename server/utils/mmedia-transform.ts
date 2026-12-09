import { HTTPError } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'
import http from '~/server/utils/http'

/** `streamPath` is set when MMedia shares a volume with MDrive; `key` is the object in the CDN bucket. */
export type TransformResult = {
  streamPath?: string
  key?: string
  contentType: string
  byteLength: number
}

/** Calls MMedia `POST /media/transform` with the shared API key. */
export default async function mmediaTransform(body: { taskType: 'transform:image' | 'transform:video'; payload: Record<string, unknown>; wait?: boolean }) {
  const { mmediaUrl, mmediaApiKey } = useRuntimeConfig().private

  if (!mmediaUrl || !mmediaApiKey) {
    throw new HTTPError({ statusCode: 500, statusMessage: 'MMedia is not configured' })
  }

  try {
    return await http<TransformResult & { jobId?: string }>('/media/transform', {
      baseURL: mmediaUrl,
      method: 'POST',
      headers: { 'x-api-key': mmediaApiKey },
      body,
    })
  } catch (error: any) {
    const status = error?.response?.status ?? error?.statusCode
    const reason = status === 401 || status === 403 ? 'MMedia rejected the API key' : status ? `MMedia answered ${status}` : 'MMedia is unreachable'

    console.error('[mmedia-transform]', reason, error?.message)
    throw new HTTPError({ statusCode: 502, statusMessage: reason })
  }
}

/** Where a transform started with `wait: false` stands; reading a finished one also clears it on MMedia. */
export interface TransformStatus {
  status: 'pending' | 'processing' | 'done' | 'error'
  /** 0 to 100 */
  progress?: number
  etaSec?: number
  error?: string
}

/** Calls MMedia `GET /media/transform/:jobId`; `undefined` when MMedia does not know the job (restarted, or already read). */
export async function mmediaTransformStatus(jobId: string): Promise<TransformStatus | undefined> {
  const { mmediaUrl, mmediaApiKey } = useRuntimeConfig().private
  try {
    return await http<TransformStatus>(`/media/transform/${encodeURIComponent(jobId)}`, {
      baseURL: mmediaUrl,
      headers: { 'x-api-key': mmediaApiKey },
      query: { ack: '1' },
    })
  } catch (error: any) {
    if ((error?.response?.status ?? error?.statusCode) === 404) return undefined
    throw error
  }
}
