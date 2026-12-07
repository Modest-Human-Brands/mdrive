import { defineTask } from 'nitro/task'

import { ZIP_RECORD_MS, zipJobStorage } from '~/server/utils/zip-jobs'

export default defineTask({
  meta: {
    name: 'cleanup:zip',
    description: 'Forget old zip job records (MMedia deletes the zip files itself)',
  },
  async run() {
    const storage = zipJobStorage()
    let deleted = 0

    for (const jobId of await storage.getKeys()) {
      const job = await storage.getItem(jobId)
      if (job && Date.now() - job.createdAt < ZIP_RECORD_MS) continue

      await storage.removeItem(jobId)
      deleted += 1
    }

    return { result: 'success', deleted }
  },
})
