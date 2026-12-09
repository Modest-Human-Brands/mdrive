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
vi.mock('nitro/runtime-config', () => ({ useRuntimeConfig: () => ({ private: { mediaRedirectUrl: 'https://cdn.example.com/', cdnR2PublicUrl: '' } }) }))

const transform = vi.fn<(body: unknown) => Promise<unknown>>()
vi.mock('~/server/utils/mmedia-transform', () => ({ default: (body: unknown) => transform(body) }))

const { getRendition, startRendition, forgetRendition, manifestKey, cdnUrl } = await import('../rendition')

const task = { cacheKey: 'cache/video/v', mediaOriginId: 'processed/org/p/v.mov', modifiers: { s: '1280x720' } }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  items.clear()
  published.clear()
  transform.mockReset()
})

describe('rendition', () => {
  it('is processing while MMedia works, then ready', async () => {
    let finish!: () => void
    transform.mockReturnValue(new Promise((resolve) => (finish = () => resolve({}))))

    await startRendition('v1', task)
    expect((await getRendition('v1'))?.state).toBe('processing')

    finish()
    await settle()
    expect((await getRendition('v1'))?.state).toBe('ready')
  })

  it('does not start the same media twice', async () => {
    transform.mockReturnValue(new Promise(() => {}))
    await startRendition('v2', task)
    await startRendition('v2', task)
    expect(transform).toHaveBeenCalledTimes(1)
  })

  it('records a failure and allows a retry after forgetting it', async () => {
    transform.mockRejectedValueOnce({ statusMessage: 'MMedia answered 400' })
    await startRendition('v3', task)
    await settle()
    expect(await getRendition('v3')).toMatchObject({ state: 'failed', error: 'MMedia answered 400' })

    await forgetRendition('v3')
    expect(await getRendition('v3')).toBeUndefined()

    transform.mockResolvedValueOnce({})
    await startRendition('v3', task)
    await settle()
    expect((await getRendition('v3'))?.state).toBe('ready')
  })

  it('names the manifest after the original file and the CDN address after the public host', () => {
    expect(manifestKey('cache/video/v', 'processed/org/p/video-0001-0001-0007-001.mov')).toBe('cache/video/v/video-0001-0001-0007-001.mpd')
    expect(cdnUrl('cache/video/v/a.mpd')).toBe('https://cdn.example.com/cache/video/v/a.mpd')
  })

  it('stays processing when MMedia times out, then turns ready once the manifest is published', async () => {
    transform.mockRejectedValueOnce({ statusMessage: 'MMedia answered 504' })
    await startRendition('v5', task)
    await settle()
    expect((await getRendition('v5'))?.state).toBe('processing')

    published.add('cache/video/v/v.mpd')
    expect((await getRendition('v5'))?.state).toBe('ready')
  })

  it('does not ask MMedia again when the manifest already exists', async () => {
    published.add('cache/video/v/v.mpd')
    await startRendition('v6', task)
    expect(transform).not.toHaveBeenCalled()
    expect((await getRendition('v6'))?.state).toBe('ready')
  })

  it('treats an old processing entry as lost', async () => {
    items.set('v4', { state: 'processing', at: Date.now() - 20 * 60_000, manifest: 'cache/video/v/v.mpd' })
    expect(await getRendition('v4')).toBeUndefined()
  })
})
