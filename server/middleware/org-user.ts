import { defineEventHandler, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'

import type { NotionMember, Resource } from '~/server/types'
import notion from '~/server/utils/notion'
import notionNormalizeId from '~/server/utils/notion-normalize-id'

/** Routes that need an API key but no org or user: health and the server-to-server webhook. */
const PROTECTED_PREFIX = '/api/'
const PUBLIC_PATHS = new Set(['/api/health'])

/** Member statuses that grant access. Unfilled, Filled and Inactive do not. */
const ALLOWED_STATUSES = new Set(['verified', 'active'])

const HEX_ID = /^[\da-f]{32}$/

/** Roles that make a member part of the team. Any other Role, or none, is a client. Lower-case. */
const TEAM_ROLES = new Set(['ceo', 'managing director', 'system', 'marketing and sales'])

/** An organization's member list is read once per interval and shared by every request (also those running at the same time). */
const CACHE_MS = 30_000
type Member = { name: string | null; role: string | null }
type OrgMember = Member & { userIds: Set<string> }
const orgMembersCache = new Map<string, { expires: number; members: Promise<OrgMember[]> }>()

function loadOrgMembers(orgPageId: string): Promise<OrgMember[]> {
  const hit = orgMembersCache.get(orgPageId)
  if (hit && hit.expires > Date.now()) return hit.members

  const members = (async () => {
    const orgPage = (await notion.pages.retrieve({ page_id: orgPageId })) as unknown as { properties: Record<string, { relation?: { id: string }[] }> }
    const relation = orgPage.properties['Organization Members']?.relation ?? []

    // One lookup per member. A relation lists at most 25 pages, far above the size of an organization here.
    const pages = await Promise.all(relation.map(({ id }) => notion.pages.retrieve({ page_id: id }) as unknown as Promise<{ properties: NotionMember['properties'] }>))

    return pages
      .filter(({ properties }) => ALLOWED_STATUSES.has(properties?.Status?.status?.name?.toLowerCase() ?? ''))
      .map(({ properties }) => ({
        name:
          properties.Name?.title
            ?.map((t) => t.plain_text)
            .join('')
            .trim() || null,
        role: properties.Role?.select?.name ?? null,
        userIds: new Set((properties.User?.relation ?? []).map((r) => notionNormalizeId(r.id).toLowerCase())),
      }))
  })()

  orgMembersCache.set(orgPageId, { expires: Date.now() + CACHE_MS, members })
  // A failed lookup is not remembered, so the next request tries again.
  members.catch(() => {
    if (orgMembersCache.get(orgPageId)?.members === members) orgMembersCache.delete(orgPageId)
  })
  return members
}

/**
 * Same rule as mdoc: members are the pages in the Organization page's "Organization Members" relation,
 * read from Notion itself, so no separate member database id is needed.
 * Returns the member's display name and Role (e.g. CEO, Marketing) when `userId` is a Verified or Active member, else undefined.
 */
async function findMember(orgPageId: string, userId: string): Promise<Member | undefined> {
  const match = (await loadOrgMembers(orgPageId)).find((m) => m.userIds.has(userId))
  return match ? { name: match.name, role: match.role } : undefined
}

/**
 * Runs after the API key check (api-key.ts, alphabetical order).
 * Every /api/** call must name an organization (`x-org-id`, its slug) and a user (`x-user-id`,
 * the Notion User page id), and that user must be a Verified or Active member of that organization.
 * The verified ids are placed on `event.context.auth` for handlers.
 */
export default defineEventHandler(async (event) => {
  const { pathname } = event.url

  if (event.req.method === 'OPTIONS' || PUBLIC_PATHS.has(pathname) || !pathname.startsWith(PROTECTED_PREFIX)) {
    return
  }

  const orgSlug = event.req.headers.get('x-org-id')?.trim()
  if (!orgSlug) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'Missing x-org-id header' })
  }

  const rawUserId = event.req.headers.get('x-user-id')?.trim()
  if (!rawUserId) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'Missing x-user-id header' })
  }

  const userId = notionNormalizeId(rawUserId).toLowerCase()
  if (!HEX_ID.test(userId)) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'x-user-id must be a Notion page id' })
  }

  const orgStorage = useStorage<Resource<'organization'>>('data:resource:organization')
  const orgs = (await orgStorage.getItems(await orgStorage.getKeys())).flatMap(({ value }) => value?.record || [])
  const org = orgs.find((o) => o.properties?.Id?.rich_text?.[0]?.text?.content === orgSlug)

  if (!org) {
    throw new HTTPError({ statusCode: 403, statusMessage: 'Unknown organization' })
  }

  let member: Member | undefined
  try {
    member = await findMember(org.id, userId)
  } catch (error) {
    console.error('org-user: member lookup failed', error)
    throw new HTTPError({ statusCode: 502, statusMessage: 'Could not verify membership' })
  }

  if (!member) {
    throw new HTTPError({ statusCode: 403, statusMessage: 'User is not a verified or active member of this organization' })
  }

  event.context.auth = { orgSlug, orgId: org.id, userId, userName: member.name, userRole: member.role, kind: member.role && TEAM_ROLES.has(member.role.toLowerCase()) ? 'team' : 'client' }
})
