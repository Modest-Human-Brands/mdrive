import { HTTPError } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'
import http from '~/server/utils/http'

/** Calls MMedia with the shared API key. Failures become a 502 that says what went wrong; an MMedia 404 passes through as `notFound`. */
export default async function mmediaRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST'
    body?: Record<string, unknown>
    what: string
    notFound?: boolean
  }
): Promise<T | null> {
  const { mmediaUrl, mmediaApiKey } = useRuntimeConfig().private

  if (!mmediaUrl || !mmediaApiKey) {
    throw new HTTPError({ statusCode: 500, statusMessage: 'MMedia is not configured' })
  }

  try {
    return await http<T>(path, {
      baseURL: mmediaUrl,
      method: options.method ?? 'GET',
      headers: { 'x-api-key': mmediaApiKey },
      body: options.body,
      timeout: 10_000,
    })
  } catch (error: any) {
    const status = error?.response?.status ?? error?.statusCode
    if (status === 404 && options.notFound) return null

    const reason = status === 401 || status === 403 ? 'MMedia rejected the API key' : status ? `MMedia answered ${status}` : 'MMedia is unreachable'
    console.error(`[mmedia] ${options.what}:`, reason, error?.message)
    throw new HTTPError({ statusCode: 502, statusMessage: `${options.what}: ${reason}` })
  }
}
