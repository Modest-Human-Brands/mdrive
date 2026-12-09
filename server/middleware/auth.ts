import { defineEventHandler } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'

import { assertApiKey, resolveAuth, type RouteKind } from '~/server/utils/auth'

/** Which check each route needs. The first match wins; a path that matches none is not an API route and is left alone. */
type ServiceRouteKind = RouteKind | 'wap'

const ROUTES: [RegExp, ServiceRouteKind][] = [
  [/^\/api\/health$/, 'public'],
  // MMedia's upload status callbacks and MCP clients: the API key, no organization.
  [/^\/webhook\//, 'service'],
  [/^\/mcp(\/|$)/, 'service'],
  // MWap's read-only key: only the released-media service routes, and nothing else accepts that key.
  [/^\/api\/service\//, 'wap'],
  [/^\/api\//, 'user'],
]

export default defineEventHandler(async (event) => {
  if (event.req.method === 'OPTIONS') return
  const kind = ROUTES.find(([pattern]) => pattern.test(event.url.pathname))?.[1]
  if (!kind || kind === 'public') return

  const { serverValidationKey, wapApiKey } = useRuntimeConfig().private
  assertApiKey(event, (kind === 'wap' ? wapApiKey : serverValidationKey) as string | undefined)
  event.context.auth = await resolveAuth(event, kind === 'wap' ? 'service' : kind)
})
