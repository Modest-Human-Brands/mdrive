// Shared auth for the Modest Human Brands services (MConnect, MDoc, MDrive, MWap). Keep the copies in step:
// only the imports at the top differ between services.
import { timingSafeEqual } from 'node:crypto'
import { HTTPError, type H3Event } from 'nitro/h3'

import notion from '~/server/utils/notion'

/**
 * Who a request acts for, set by server/middleware/auth.ts.
 * - `user`: an Organization Member acting through an app (`x-org-id` + `x-user-id`)
 * - `system`: this or another service acting for an organization, with no member (`x-org-id` only); a `system`
 *   route that also gets `x-user-id` checks it and acts for that member
 * - `service`: a service call that is not scoped to an organization (API key only)
 */
export interface Auth {
  actor: 'user' | 'system' | 'service'
  /** The Notion Organization page id (lowercase, dashed). Empty for `service`. */
  orgId: string
  /** The organization's `Id` text (e.g. `modest-human-brands`), which storage is keyed by. Empty for `service`. */
  orgSlug: string
  /** The Notion Organization Member page id (lowercase, dashed), from `x-user-id`. Null unless `user`. */
  memberId: string | null
  /** The Notion User page the member links to, for writing `User` relations. Null when there is none. */
  userPageId: string | null
  name: string | null
  /** The member's Role, e.g. CEO or Marketing. */
  role: string | null
  /** `team` when the Role is a team role, otherwise `client`. Null unless `user`. */
  kind: 'team' | 'client' | null
}

export type RouteKind = 'public' | 'service' | 'system' | 'user'

/** A Notion page id, dashes optional. */
export const NOTION_UUID = /^[\da-f]{8}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{12}$/i

/** One spelling of a Notion id: lowercase, with dashes. */
export const toUuid = (id: string) =>
  id
    .replaceAll('-', '')
    .toLowerCase()
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

/** The one error shape of every service: `data.errors[{ field, message, code }]`. */
export function authError(statusCode: number, statusMessage: string, field: string, message: string, code: string) {
  const error = new HTTPError({
    statusCode,
    statusMessage,
    message,
    data: { errors: [{ field, message, code }] },
  })
  error.stack = undefined
  return error
}

export function getAuth(event: H3Event): Auth {
  const auth = (event.context as { auth?: Auth }).auth
  if (!auth) throw authError(401, 'Unauthorized', 'x-api-key', 'This request is not authenticated.', 'unauthorized')
  return auth
}

// --- API key

const sameSecret = (provided: string, expected: string) => {
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 503 when no key is configured (never "no protection"), 401 when the key is missing or wrong. */
export function assertApiKey(event: H3Event, expected: string | undefined) {
  if (!expected) throw authError(503, 'Service Unavailable', 'x-api-key', 'No API key is configured on this server.', 'not_configured')
  const provided = event.req.headers.get('x-api-key')
  if (!provided || !sameSecret(provided, expected)) throw authError(401, 'Unauthorized', 'x-api-key', 'A valid x-api-key header is required.', 'unauthorized')
}

/** True when `provided` equals the configured secret; for webhook secrets sent another way. */
export const matchesSecret = (provided: string | null | undefined, expected: string | undefined) => !!provided && !!expected && sameSecret(provided, expected)

// --- Organizations and members, read from Notion and shared by every request for 30 seconds

/** Member statuses that may act. Unfilled, Filled and Inactive may not. */
const MEMBER_STATUSES = new Set(['verified', 'active'])
/** Roles that make a member part of the team. Any other Role, or none, is a client. Lower-case. */
const TEAM_ROLES = new Set(['ceo', 'managing director', 'system', 'marketing and sales'])
const CACHE_MS = 30_000

interface Member {
  name: string | null
  role: string | null
  userPageId: string | null
}

interface Organization {
  id: string
  slug: string
  /** Members whose status lets them act, by member page id. */
  members: Map<string, Member>
}

type RichText = { plain_text?: string; text?: { content?: string } }[]
/** The Notion properties read here, of the Organization and Organization Member pages. */
type Property = {
  relation?: { id: string }[]
  status?: { name?: string } | null
  select?: { name?: string } | null
  rich_text?: RichText
  title?: RichText
}
type Properties = Record<string, Property | undefined>
const textOf = (property: { rich_text?: RichText; title?: RichText } | undefined) =>
  (property?.rich_text ?? property?.title ?? [])
    .map((t) => t.plain_text ?? t.text?.content ?? '')
    .join('')
    .trim()

const orgCache = new Map<string, { expires: number; org: Promise<Organization | null> }>()

/** The organization page, or null when the id is no Organization page this integration can read. */
function loadOrganization(orgId: string): Promise<Organization | null> {
  const hit = orgCache.get(orgId)
  if (hit && hit.expires > Date.now()) return hit.org

  const org = (async () => {
    const page = (await notion.pages.retrieve({ page_id: orgId }).catch((error: { code?: string; status?: number }) => {
      if (error?.code === 'object_not_found' || error?.code === 'validation_error' || error?.status === 404) return null
      throw error
    })) as { id: string; properties?: Properties } | null
    const properties = page?.properties
    // Any other page the integration can read must not pass for an organization.
    if (!page || !properties?.['Organization Members'] || !properties.Id) return null

    const relation: { id: string }[] = properties['Organization Members'].relation ?? []
    // One lookup per member. A relation lists at most 25 pages, far above the size of an organization here.
    const pages = await Promise.all(
      relation.map(
        ({ id }) =>
          notion.pages.retrieve({ page_id: id }) as unknown as Promise<{
            id: string
            properties: Properties
          }>
      )
    )
    const members = new Map<string, Member>()
    for (const member of pages) {
      const p = member.properties ?? {}
      const status = (p.Status?.status?.name ?? p.Status?.select?.name ?? '').toLowerCase()
      if (!MEMBER_STATUSES.has(status)) continue
      const user = p.User?.relation?.[0]?.id as string | undefined
      members.set(toUuid(member.id), {
        name: textOf(p.Name) || null,
        role: p.Role?.select?.name ?? null,
        userPageId: user ? toUuid(user) : null,
      })
    }
    return { id: toUuid(page.id), slug: textOf(properties.Id) || toUuid(page.id), members }
  })()

  orgCache.set(orgId, { expires: Date.now() + CACHE_MS, org })
  // A failed lookup is not remembered, so the next request tries again.
  org.catch(() => {
    if (orgCache.get(orgId)?.org === org) orgCache.delete(orgId)
  })
  return org
}

function readId(event: H3Event, header: 'x-org-id' | 'x-user-id', fallback?: string | null) {
  const value = (event.req.headers.get(header) ?? fallback ?? '').trim()
  const label = header === 'x-org-id' ? 'the Notion page ID of the organization' : 'the Notion page ID of the organization member'
  if (!value) throw authError(400, 'Bad Request', header, `An ${header} header is required: ${label}.`, 'required')
  if (!NOTION_UUID.test(value)) throw authError(400, 'Bad Request', header, `${header} must be ${label}.`, 'invalid_format')
  return toUuid(value)
}

async function organizationOf(orgId: string) {
  let org: Organization | null
  try {
    org = await loadOrganization(orgId)
  } catch (error) {
    console.error('[auth] organization lookup failed', error)
    throw authError(502, 'Bad Gateway', 'x-org-id', 'Could not read the organization from Notion.', 'lookup_failed')
  }
  if (!org) throw authError(404, 'Not Found', 'x-org-id', 'No organization has this ID.', 'organization_not_found')
  return org
}

/**
 * Checks a request of the given kind, after its API key, and returns who it acts for. In order: the org and member
 * headers (400), that the organization exists (404) and that the member is Verified or Active in it (403).
 * `orgFallback` is used when there is no `x-org-id` header (webhooks that pass the organization in their URL).
 */
export async function resolveAuth(event: H3Event, kind: Exclude<RouteKind, 'public'>, orgFallback?: string | null): Promise<Auth> {
  if (kind === 'service')
    return {
      actor: 'service',
      orgId: '',
      orgSlug: '',
      memberId: null,
      userPageId: null,
      name: null,
      role: null,
      kind: null,
    }

  const orgId = readId(event, 'x-org-id', orgFallback)
  // A `system` route still acts for a member when one is named.
  const memberId = kind === 'user' || event.req.headers.get('x-user-id') ? readId(event, 'x-user-id') : null
  const org = await organizationOf(orgId)
  if (!memberId)
    return {
      actor: 'system',
      orgId: org.id,
      orgSlug: org.slug,
      memberId: null,
      userPageId: null,
      name: null,
      role: null,
      kind: null,
    }

  const member = org.members.get(memberId)
  if (!member) throw authError(403, 'Forbidden', 'x-user-id', 'This member is not a verified or active member of the organization.', 'not_a_member')
  return {
    actor: 'user',
    orgId: org.id,
    orgSlug: org.slug,
    memberId,
    userPageId: member.userPageId,
    name: member.name,
    role: member.role,
    kind: member.role && TEAM_ROLES.has(member.role.toLowerCase()) ? 'team' : 'client',
  }
}

/** The answer of `GET /api/access`: who the caller is, the same in every service. */
export function accessProfile(auth: Auth) {
  return {
    organization: { id: auth.orgId, slug: auth.orgSlug },
    member: { id: auth.memberId, userId: auth.userPageId, name: auth.name, role: auth.role },
    role: auth.kind,
  }
}
