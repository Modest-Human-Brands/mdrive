import { describe, expect, it, vi } from 'vitest'

vi.mock('nitro/runtime-config', () => ({
  useRuntimeConfig: () => ({
    public: { mediaUrl: 'https://drive.test/' },
    private: { serverValidationKey: 'k' },
  }),
}))

const { dimensionsOf, previewUrl, releasedServiceMedia, splitMediaRest, toServiceMedia } = await import('../service-media')

type Record = Parameters<typeof toServiceMedia>[0]

function media(slug: string, status: string, extra: Partial<Record['properties']> | any = {}): Record {
  return {
    id: `id-${slug}`,
    created_time: '2026-01-01T00:00:00.000Z',
    last_edited_time: '2026-02-01T00:00:00.000Z',
    properties: {
      Slug: { type: 'formula', formula: { string: slug } },
      Name: { type: 'title', title: [{ plain_text: `${slug}.jpg` }] },
      Status: { type: 'status', status: { name: status } },
      Type: { type: 'select', select: { name: 'Photo' } },
      Resolution: { type: 'select', select: { name: '1080p' } },
      'Aspect ratio': { type: 'select', select: { name: '3:2' } },
      ...extra,
    },
  } as unknown as Record
}

describe('releasedServiceMedia', () => {
  it('returns only released media, as unsigned stable paths', () => {
    const list = releasedServiceMedia([media('a', 'Release'), media('b', 'Approved'), media('c', 'Awaiting'), media('d', 'Held'), media('e', 'Release')])

    expect(list.map((m) => m.slug)).toEqual(['a', 'e'])
    for (const item of list) {
      expect(item.path).toBe(`/media/image/${item.slug}`)
      expect(JSON.stringify(item)).not.toMatch(/exp=|sig=/)
    }
  })

  it('returns nothing when no media is released', () => {
    expect(releasedServiceMedia([media('a', 'Pending')])).toEqual([])
  })
})

describe('toServiceMedia', () => {
  it('describes a photo', () => {
    expect(
      toServiceMedia(
        media('shot', 'Release', {
          Description: { rich_text: [{ plain_text: 'A harbour', text: { content: 'A harbour' } }] },
        })
      )
    ).toMatchObject({
      id: 'id-shot',
      slug: 'shot',
      kind: 'image',
      path: '/media/image/shot',
      mime: 'image/jpeg',
      width: 1620,
      height: 1080,
      title: 'shot',
      alt: 'A harbour',
      updatedAt: '2026-02-01T00:00:00.000Z',
    })
  })

  it('adds duration for video only and uses the video path', () => {
    const video = toServiceMedia(
      media('clip', 'Release', {
        Type: { select: { name: 'Video' } },
        Duration: { number: 12.5 },
        Name: { title: [{ plain_text: 'clip.mp4' }] },
      })
    )
    expect(video).toMatchObject({
      kind: 'video',
      path: '/media/video/clip',
      mime: 'video/mp4',
      duration: 12.5,
    })
    expect(toServiceMedia(media('p', 'Release'))).not.toHaveProperty('duration')
  })

  it('leaves unknown dimensions and alt null', () => {
    expect(toServiceMedia(media('x', 'Release', { Resolution: undefined }))).toMatchObject({
      width: null,
      height: null,
      alt: null,
    })
  })
})

describe('dimensionsOf', () => {
  it('uses the short side and the ratio, portrait included', () => {
    expect(dimensionsOf(media('a', 'Release', { 'Aspect ratio': { select: { name: '2:3' } } }).properties)).toEqual({ width: 1080, height: 1620 })
  })
})

describe('splitMediaRest', () => {
  it('keeps <args>/<slug> and gives a bare slug the default rendition', () => {
    expect(splitMediaRest('image', 's_100x100/abc')).toMatchObject({
      rawArgs: 's_100x100',
      rawMediaId: 'abc',
      canonicalRest: 's_100x100/abc',
    })
    expect(splitMediaRest('image', 'abc')).toMatchObject({
      rawMediaId: 'abc',
      canonicalRest: 's_810x1080/abc',
    })
    expect(splitMediaRest('video', 'abc').canonicalRest).toBe('s_1280x720/abc')
  })
})

describe('previewUrl', () => {
  it('is absolute and carries the signature query', () => {
    expect(previewUrl('shot', 'image', '?exp=1&sig=x')).toBe('https://drive.test/media/image/s_810x1080/shot?exp=1&sig=x')
  })
})
