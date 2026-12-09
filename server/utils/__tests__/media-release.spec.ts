import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The media cache as the sync and the write-through leave it: page id -> resource. */
const pages = new Map<string, unknown>()
const storage = {
  getKeys: vi.fn(async () => [...pages.keys()]),
  getItems: vi.fn(async (keys: string[]) => keys.map((key) => ({ key, value: pages.get(key) }))),
}
vi.mock('nitro/storage', () => ({ useStorage: () => storage }))

const { default: isMediaReleased, forgetMediaReleases } = await import('../media-release')

function setMedia(id: string, slug: string, status: string) {
  pages.set(id, {
    type: 'media',
    record: {
      properties: { Slug: { formula: { string: slug } }, Status: { status: { name: status } } },
    },
  })
}

beforeEach(() => {
  pages.clear()
  forgetMediaReleases()
  vi.clearAllMocks()
})

describe('isMediaReleased', () => {
  it('answers released, not released and unknown', async () => {
    setMedia('p1', 'photo', 'Release')
    setMedia('p2', 'video', 'Review')

    expect(await isMediaReleased('photo')).toBe(true)
    expect(await isMediaReleased('video')).toBe(false)
    expect(await isMediaReleased('missing')).toBeUndefined()
    expect(storage.getKeys).toHaveBeenCalledTimes(1)
  })

  it('honours a fresh release at once once the cache is told about the change', async () => {
    setMedia('p1', 'photo', 'Approved')
    expect(await isMediaReleased('photo')).toBe(false)

    setMedia('p1', 'photo', 'Release')
    forgetMediaReleases()

    expect(await isMediaReleased('photo')).toBe(true)
  })

  it('stops serving media publicly as soon as a release is undone', async () => {
    setMedia('p1', 'photo', 'Release')
    expect(await isMediaReleased('photo')).toBe(true)

    setMedia('p1', 'photo', 'Awaiting')
    forgetMediaReleases()

    expect(await isMediaReleased('photo')).toBe(false)
  })

  it('finds a new upload and loses a deleted file at once', async () => {
    expect(await isMediaReleased('new')).toBeUndefined()

    setMedia('p9', 'new', 'Review')
    forgetMediaReleases()
    expect(await isMediaReleased('new')).toBe(false)

    pages.delete('p9')
    forgetMediaReleases()
    expect(await isMediaReleased('new')).toBeUndefined()
  })

  it('answers from one scan for 15 seconds, then scans again', async () => {
    setMedia('p1', 'photo', 'Review')
    const start = 1_000_000

    expect(await isMediaReleased('photo', start)).toBe(false)
    setMedia('p1', 'photo', 'Release') // changed in Notion directly: no forget
    expect(await isMediaReleased('photo', start + 15_000)).toBe(false)
    expect(await isMediaReleased('photo', start + 15_001)).toBe(true)
    expect(storage.getKeys).toHaveBeenCalledTimes(2)
  })

  it('shares one scan between requests that arrive together', async () => {
    setMedia('p1', 'photo', 'Release')

    const answers = await Promise.all([isMediaReleased('photo'), isMediaReleased('photo'), isMediaReleased('other')])

    expect(answers).toEqual([true, true, undefined])
    expect(storage.getKeys).toHaveBeenCalledTimes(1)
  })

  it('never caches a scan that read the media before a change', async () => {
    setMedia('p1', 'photo', 'Approved')
    // The scan reads the old state, then the photo is released while the scan is still running.
    storage.getItems.mockImplementationOnce(async (keys: string[]) => {
      const read = keys.map((key) => ({ key, value: structuredClone(pages.get(key)) }))
      setMedia('p1', 'photo', 'Release')
      forgetMediaReleases()
      return read
    })

    expect(await isMediaReleased('photo')).toBe(false) // the request that raced answers what it read
    expect(await isMediaReleased('photo')).toBe(true) // the next one does not reuse that stale scan
  })
})
