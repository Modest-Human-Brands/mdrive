import { defineEventHandler } from 'nitro/h3'

import { getAuth } from '~/server/utils/org-access'

/** Who the caller is: the organization, the verified member and whether they act as client or team. */
export default defineEventHandler((event) => {
  const { orgSlug, userId, userName, userRole, kind } = getAuth(event)

  return {
    organization: { id: orgSlug },
    user: { id: userId, name: userName },
    role: kind,
    memberRole: userRole,
  }
})
