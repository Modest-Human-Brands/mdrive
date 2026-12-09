import { defineEventHandler, readValidatedBody, HTTPError } from 'nitro/h3'
import { useStorage } from 'nitro/storage'
import { randomUUID } from 'uncrypto'
import { z } from 'zod'
import { assertMediaAccess, getAuth } from '~/server/utils/org-access'

const commentSchema = z.object({
  mediaIds: z.array(z.string()).min(1, 'Must provide at least one media ID'),
  parentId: z.string().nullable().optional(),
  text: z.string().min(1, 'Comment text cannot be empty'),
  coordinates: z
    .object({
      x: z.number(),
      y: z.number(),
      /** Size of a selected area, as percentages of the media; absent for a point */
      w: z.number().positive().max(100).optional(),
      h: z.number().positive().max(100).optional(),
    })
    .nullable()
    .optional(),
  /** Second of the video the comment is about; ignored on replies */
  timecodeSec: z.number().min(0).nullable().optional(),
  // Accepted for older clients but ignored: the author is the verified member.
  author: z.unknown().optional(),
})

export default defineEventHandler(async (event) => {
  try {
    const { mediaIds, parentId, text, coordinates, timecodeSec } = await readValidatedBody(event, commentSchema)

    await assertMediaAccess(event, mediaIds)

    const auth = getAuth(event)
    const author = { name: auth.name ?? 'Member', role: auth.role ?? 'Member' }

    const commentStorage = useStorage('data:comment')
    const createdComments = []

    const now = new Date().toISOString()

    for (const mediaId of mediaIds) {
      const commentId = `cmt_${randomUUID().slice(0, 8)}`

      const commentRecord = {
        commentId,
        mediaId,
        parentId: parentId || null,
        text,
        coordinates: parentId ? null : coordinates || null,
        timecodeSec: parentId ? null : (timecodeSec ?? null),
        author,
        createdAt: now,
      }

      await commentStorage.setItem(commentId, commentRecord)
      createdComments.push(commentRecord)
    }

    return {
      comments: createdComments,
    }
  } catch (error: any) {
    console.error('API /media/comments POST Error:', JSON.stringify(error, null, 2))

    throw new HTTPError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || 'Internal Server Error',
    })
  }
})
