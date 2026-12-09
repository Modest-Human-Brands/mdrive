import { beforeEach, describe, expect, it, vi } from 'vitest'

const items = new Map<string, unknown>()
/** Keys published in the CDN bucket. */
const published = new Set<string>()
vi.mock('nitro/storage', () => ({
  useStorage: (name: string) =>
    name === 'cdnR2'
      ? { hasItem: vi.fn(async (key: string) => published.has(key)) }
      : {
          getItem: vi.fn(async (key: string) => items.get(key) ?? null),
          setItem: vi.fn(async (key: string, value: unknown) => void items.set(key, value)),
          removeItem: vi.fn(async (key: string) => void items.delete(key)),
        },
}))
vi.mock('nitro/runtime-config', () => ({
  useRuntimeConfig: () => ({
    private: { mediaRedirectUrl: 'https://media.example.com/', cdnR2PublicUrl: 'https://cdn.example.com/' },
  }),
}))

const transform = vi.fn<(body: unknown) => Promise<unknown>>()
const status = vi.fn<(jobId: string) => Promise<unknown>>()
vi.mock('~/server/utils/mmedia-transform', () => ({
  default: (body: unknown) => transform(body),
  mmediaTransformStatus: (jobId: string) => status(jobId),
}))

const { getRendition, startRendition, forgetRendition, manifestKey, cdnUrl, renditionFolder } = await import('../rendition')

const task = {
  cacheKey: 'cache/video/v',
  mediaOriginId: 'processed/org/p/v.mov',
  modifiers: { s: '1280x720' },
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  items.clear()
  published.clear()
  transform.mockReset()
  status.mockReset()
  transform.mockResolvedValue({ jobId: 'job-1' })
})

describe('rendition', () => {
  it('follows the MMedia job: processing with progress, then ready', async () => {
    status.mockResolvedValueOnce({ status: 'processing', progress: 40, etaSec: 90 })
    await startRendition('v1', task)
    expect(transform).toHaveBeenCalledWith(expect.objectContaining({ wait: false }))
    expect(await getRendition('v1')).toMatchObject({
      state: 'processing',
      progress: 40,
      etaSec: 90,
    })

    status.mockResolvedValueOnce({ status: 'done' })
    expect((await getRendition('v1'))?.state).toBe('ready')
  })

  it('does not start the same media twice', async () => {
    status.mockResolvedValue({ status: 'processing', progress: 1 })
    await startRendition('v2', task)
    await startRendition('v2', task)
    expect(transform).toHaveBeenCalledTimes(1)
  })

  it('shows the failure MMedia reports and allows a retry after forgetting it', async () => {
    status.mockResolvedValueOnce({ status: 'error', error: 'The encoder was stopped' })
    await startRendition('v3', task)
    expect(await getRendition('v3')).toMatchObject({
      state: 'failed',
      error: 'The encoder was stopped',
    })

    await forgetRendition('v3')
    expect(await getRendition('v3')).toBeUndefined()

    status.mockResolvedValueOnce({ status: 'done' })
    await startRendition('v3', task)
    expect((await getRendition('v3'))?.state).toBe('ready')
  })

  it('fails when MMedia cannot take the job', async () => {
    transform.mockRejectedValueOnce({ statusMessage: 'MMedia answered 400' })
    await startRendition('v7', task)
    expect(await getRendition('v7')).toMatchObject({
      state: 'failed',
      error: 'MMedia answered 400',
    })
  })

  it('fails when MMedia has forgotten the job', async () => {
    status.mockResolvedValueOnce(undefined)
    await startRendition('v8', task)
    expect((await getRendition('v8'))?.state).toBe('failed')
  })

  it('keeps what it knows while MMedia is unreachable', async () => {
    await startRendition('v9', task)
    status.mockRejectedValueOnce(new Error('down'))
    expect((await getRendition('v9'))?.state).toBe('processing')
  })

  it('names the manifest after the original file and the CDN address after the public host', () => {
    expect(manifestKey('cache/video/v', 'processed/org/p/video-0001-0001-0007-001.mov')).toBe('cache/video/v/video-0001-0001-0007-001.mpd')
    expect(cdnUrl('cache/video/v/a.mpd')).toBe('https://cdn.example.com/cache/video/v/a.mpd')
  })

  it('puts the files in a stable folder that cannot be guessed from the slug', () => {
    const folder = renditionFolder('video-0001')
    expect(folder).toBe(renditionFolder('video-0001'))
    expect(folder).toMatch(/^cache\/video\/video-0001-[0-9a-f]{24}$/)
    expect(renditionFolder('video-0002')).not.toBe(folder)
  })

  it('turns ready once the manifest is published, whatever the job says', async () => {
    status.mockResolvedValue({ status: 'processing', progress: 99 })
    await startRendition('v5', task)
    published.add('cache/video/v/v.mpd')
    expect((await getRendition('v5'))?.state).toBe('ready')
  })

  it('does not ask MMedia again when the manifest already exists', async () => {
    published.add('cache/video/v/v.mpd')
    await startRendition('v6', task)
    expect(transform).not.toHaveBeenCalled()
    expect((await getRendition('v6'))?.state).toBe('ready')
  })

  it('treats an old processing entry without a job as lost', async () => {
    items.set('v4', {
      state: 'processing',
      at: Date.now() - 20 * 60_000,
      manifest: 'cache/video/v/v.mpd',
    })
    expect(await getRendition('v4')).toBeUndefined()
  })
})
