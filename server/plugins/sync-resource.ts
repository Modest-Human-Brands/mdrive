import { definePlugin } from 'nitro'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { runTask } from 'nitro/task'

/**
 * Reads the Notion resources once at start-up (a fresh deploy has an empty cache until the first cron slot).
 * `NITRO_MDRIVE_PRIVATE_SYNC_INTERVAL_SECONDS` additionally repeats the sync on that interval (used by the test harness;
 * leave empty in production, the cron in nitro.config.ts covers it).
 */
export default definePlugin(() => {
  const run = () => runTask('sync:resource').catch((error) => console.warn('[sync:resource] start-up sync failed', error))

  setTimeout(run, 2000)

  const seconds = Number(useRuntimeConfig().private.syncIntervalSeconds)
  if (Number.isFinite(seconds) && seconds >= 5) setInterval(run, seconds * 1000).unref()
})
