import { useStorage } from 'nitro/storage'

import mmediaRequest from '~/server/utils/mmedia-request'

export const ZIP_MAX_FILES = 100
export const ZIP_MAX_BYTES = 2 * 1024 ** 3
export const ZIP_LINK_SECONDS = 3600
/** Job records are dropped by the `cleanup:zip` task after this long; MMedia deletes the zip file itself (8 hours by default). */
export const ZIP_RECORD_MS = 24 * 60 * 60 * 1000

/** Who asked for a zip. The building and the file belong to MMedia; only the owner may ask for its state or link. */
export type ZipJob = {
  jobId: string
  orgSlug: string
  projectId: string
  userId: string
  fileCount: number
  createdAt: number
}

export type ZipFile = { name: string; key: string }

export type ZipStatus = {
  jobId: string
  state: 'preparing' | 'ready' | 'failed'
  fileCount: number
  key?: string
  bytes?: number
  error?: string
  availableUntil?: string
}

export const zipJobStorage = () => useStorage<ZipJob>('data:zip-job')

/** Asks MMedia to build the zip of these processed files. */
export const startZip = (job: ZipJob, files: ZipFile[]) =>
  mmediaRequest('/zip', {
    method: 'POST',
    body: { jobId: job.jobId, orgSlug: job.orgSlug, projectKey: job.projectId, files },
    what: 'Cannot start the zip',
  })

/** State of a zip at MMedia; null when MMedia no longer has it (finished long ago and deleted). */
export const zipStatus = (jobId: string) =>
  mmediaRequest<ZipStatus>(`/zip/${encodeURIComponent(jobId)}`, {
    what: 'Cannot read the zip',
    notFound: true,
  })
