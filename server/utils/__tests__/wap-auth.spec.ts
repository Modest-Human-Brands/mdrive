import { describe, expect, it, vi } from 'vitest'

vi.mock('nitro/runtime-config', () => ({
  useRuntimeConfig: () => ({ private: { serverValidationKey: 'main-key', wapApiKey: 'wap-key' } }),
}))
vi.mock('~/server/utils/notion', () => ({ default: {} }))

const { default: middleware } = await import('../../middleware/auth')

const run = (path: string, key?: string) => {
  const headers = new Headers(key ? { 'x-api-key': key } : {})
  const event = {
    req: { method: 'GET', headers },
    url: new URL(`http://x${path}`),
    context: {} as Record<string, any>,
  }
  return (middleware as any)(event).then(() => event.context.auth)
}

describe('MWap service key', () => {
  it('opens /api/service/** and nothing else', async () => {
    await expect(run('/api/service/media/1', 'wap-key')).resolves.toMatchObject({
      actor: 'service',
    })
    await expect(run('/api/projects', 'wap-key')).rejects.toMatchObject({ statusCode: 401 })
    await expect(run('/webhook/uploads/status', 'wap-key')).rejects.toMatchObject({
      statusCode: 401,
    })
  })

  it('does not accept the main key on the service routes, nor a missing key', async () => {
    await expect(run('/api/service/media/1', 'main-key')).rejects.toMatchObject({
      statusCode: 401,
    })
    await expect(run('/api/service/projects/1/media')).rejects.toMatchObject({ statusCode: 401 })
  })
})
