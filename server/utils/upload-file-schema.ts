import { z } from 'zod'

/** Extensions MMedia can process, by kind. The generated name carries the kind, so audio is not accepted yet. */
export const PHOTO_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'cr2', 'tiff', 'gif', 'heic'])
export const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm'])
export const MAX_FILES_PER_BATCH = 50
export const MAX_FILE_BYTES = 20 * 1024 ** 3

/** One file of an upload request: image or video, a supported extension for its kind, and a sane size. */
export const uploadFileSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    mimeType: z.string().regex(/^(image|video)\//, 'Only image and video files can be uploaded'),
    sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES),
  })
  .superRefine((file, ctx) => {
    const ext = file.filename.split('.').pop()?.toLowerCase() ?? ''
    const allowed = file.mimeType.startsWith('video/') ? VIDEO_EXTENSIONS : PHOTO_EXTENSIONS
    if (!allowed.has(ext)) {
      ctx.addIssue({
        code: 'custom',
        path: ['filename'],
        message: `.${ext} is not a supported ${file.mimeType.split('/')[0]} file type`,
      })
    }
  })
