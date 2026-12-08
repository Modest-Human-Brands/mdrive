import { defineEventHandler } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'

import { assertApiKey, resolveAuth, type RouteKind } from '~/server/utils/auth'

/** Which check each route needs. The first match wins; a path that matches none is not an API route and is left alone. */
const ROUTES: [RegExp, RouteKind][] = [
  [/^\/api\/health$/, 'public'],
  // MMedia's upload status callbacks and MCP clients: the API key, no organization.
  [/^\/webhook\//, 'service'],
  [/^\/mcp(\/|$)/, 'service'],
  [/^\/api\//, 'user'],
]

export default defineEventHandler(async (event) => {
  if (event.req.method === 'OPTIONS') return
  const kind = ROUTES.find(([pattern]) => pattern.test(event.url.pathname))?.[1]
  if (!kind || kind === 'public') return

  assertApiKey(event, useRuntimeConfig().private.serverValidationKey as string | undefined)
  event.context.auth = await resolveAuth(event, kind)
})
