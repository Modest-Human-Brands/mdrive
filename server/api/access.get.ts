import { defineEventHandler } from 'nitro/h3'

import { accessProfile, getAuth } from '~/server/utils/auth'

/** Who the caller is: the organization, the verified member and whether they act as client or team. */
export default defineEventHandler((event) => accessProfile(getAuth(event)))
