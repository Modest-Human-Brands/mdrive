import { beforeEach, describe, expect, it, vi } from 'vitest'

const records = new Map<string, unknown>()
const storage = {
  getItem: vi.fn(async (key: string) => records.get(key)),
  getKeys: vi.fn(async () => [...records.keys()].filter((k) => k.startsWith('m'))),
  getItems: vi.fn(async (keys: string[]) => keys.map((key) => ({ key, value: records.get(key) }))),
}
vi.mock('nitro/storage', () => ({ useStorage: () => storage }))
vi.mock('nitro/runtime-config', () => ({
  useRuntimeConfig: () => ({
    public: { mediaUrl: 'https://drive.test' },
    private: { serverValidationKey: 'k' },
  }),
}))

const released = new Map<string, boolean>()
vi.mock('~/server/utils/media-release', () => ({
  default: async (slug: string) => released.get(slug),
}))

const { default: listRoute } = await import('../../api/service/projects/[projectId]/media.get')
const { default: oneRoute } = await import('../../api/service/media/[mediaId].get')
const { default: previewRoute } = await import('../../api/service/media/[mediaId]/preview.get')

const call = (handler: any, params: Record<string, string>) => {
  const headers = new Headers()
  // nitro/h3's getRouterParam reads event.context.params
  return handler({ context: { params }, req: { headers: new Headers() }, res: { headers } }).then((body: any) => ({ body, headers }))
}

const media = (id: string, slug: string, status: string) => ({
  record: {
    id,
    last_edited_time: 't',
    properties: {
      Slug: { formula: { string: slug } },
      Name: { title: [{ plain_text: `${slug}.jpg` }] },
      Status: { status: { name: status } },
      Type: { select: { name: 'Photo' } },
      'Project Slug': { rollup: { array: [{ formula: { string: 'proj' } }] } },
    },
  },
})

beforeEach(() => {
  records.clear()
  released.clear()
  records.set('p1', {
    record: { id: 'p1', properties: { Slug: { formula: { string: 'proj' } } } },
  })
  records.set('m1', media('m1', 'live', 'Release'))
  records.set('m2', media('m2', 'draft', 'Approved'))
  released.set('live', true)
  released.set('draft', false)
})

describe('service media routes', () => {
  it('lists only released media of a project', async () => {
    const { body } = await call(listRoute, { projectId: 'p1' })
    expect(body.data.map((m: any) => m.slug)).toEqual(['live'])
    expect(body.totalItems).toBe(1)
  })

  it('serves a released media and hides an unreleased one', async () => {
    expect((await call(oneRoute, { mediaId: 'm1' })).body).toMatchObject({
      slug: 'live',
      path: '/media/image/live',
    })
    await expect(call(oneRoute, { mediaId: 'm2' })).rejects.toMatchObject({ status: 404 })
  })

  it('previews an unreleased media with a signed, uncached URL', async () => {
    const { body, headers } = await call(previewRoute, { mediaId: 'm2' })
    expect(body).toMatchObject({ released: false, path: '/media/image/draft' })
    expect(body.previewUrl).toMatch(/^https:\/\/drive\.test\/media\/image\/s_810x1080\/draft\?exp=\d+&sig=/)
    expect(headers.get('cache-control')).toBe('no-store')
  })
})
