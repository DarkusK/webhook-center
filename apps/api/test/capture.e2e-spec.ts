import { ConfigService } from '@nestjs/config'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { AppModule } from '../src/app.module.js'
import { configureApp } from '../src/configure-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'
import request from 'supertest'

const CAPTURE_TOKEN = 'test-capture-token'
const MAX_BODY_SIZE_BYTES = 1024 * 1024
const oversizedBody = 'a'.repeat(MAX_BODY_SIZE_BYTES + 1)
const maxSizedBody = 'b'.repeat(MAX_BODY_SIZE_BYTES)
function capturePath(token: string): string {
  return `/hooks/${token}`
}
describe('Public webhook capture', () => {
  let prisma: PrismaService
  let app: NestExpressApplication
  const supportedRequests = [
    {
      method: 'GET',
      send: () => request(app.getHttpServer()).get(capturePath(CAPTURE_TOKEN)),
    },
    {
      method: 'POST',
      send: () => request(app.getHttpServer()).post(capturePath(CAPTURE_TOKEN)),
    },
    {
      method: 'PUT',
      send: () => request(app.getHttpServer()).put(capturePath(CAPTURE_TOKEN)),
    },
    {
      method: 'PATCH',
      send: () => request(app.getHttpServer()).patch(capturePath(CAPTURE_TOKEN)),
    },
    {
      method: 'DELETE',
      send: () => request(app.getHttpServer()).delete(capturePath(CAPTURE_TOKEN)),
    },
  ]

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()
    prisma = moduleFixture.get(PrismaService)
    const configService = moduleFixture.get(ConfigService)
    const databaseUrl = configService.getOrThrow<string>('DATABASE_URL')
    const parsedUrl = new URL(databaseUrl)

    if (parsedUrl.pathname !== '/webhook_test') {
      throw new Error('Refusing to run tests outside webhook_test')
    }

    app = moduleFixture.createNestApplication<NestExpressApplication>({ rawBody: true })
    configureApp(app)
    await app.init()
  })

  beforeEach(async () => {
    await prisma.user.deleteMany()
    await prisma.user.create({
      data: {
        email: 'user@example.com',
        passwordHash: 'fwfaw52512gagtawga',
        endpoints: {
          create: {
            name: 'Test Endpoint',
            captureToken: CAPTURE_TOKEN,
          },
        },
      },
    })
  })

  it.each(supportedRequests)('accepts a public $method request', async ({ send, method }) => {
    const response = await send()
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ received: true })
    const event = await prisma.webhookEvent.findFirstOrThrow()
    expect(event.method).toBe(method)
    const eventCount = await prisma.webhookEvent.count()
    expect(eventCount).toBe(1)
  })
  it('returns 404 for an unknown token', async () => {
    const response = await request(app.getHttpServer()).get(capturePath('unknown-token'))
    expect(response.status).toBe(404)
    const eventCount = await prisma.webhookEvent.count()
    expect(eventCount).toBe(0)
  })
  it('returns 404 for a deleted endpoint', async () => {
    await prisma.webhookEndpoint.delete({ where: { captureToken: CAPTURE_TOKEN } })
    const response = await request(app.getHttpServer()).get(capturePath(CAPTURE_TOKEN))
    expect(response.status).toBe(404)
    const eventCount = await prisma.webhookEvent.count()
    expect(eventCount).toBe(0)
  })
  it('returns 405 and Allow header for an unsupported method', async () => {
    const response = await request(app.getHttpServer()).head(capturePath(CAPTURE_TOKEN))
    expect(response.status).toBe(405)
    expect(response.headers.allow).toBe('GET, POST, PUT, PATCH, DELETE')
    const eventCount = await prisma.webhookEvent.count()
    expect(eventCount).toBe(0)
  })
  it('rejects a request body larger than 1 MiB without storing an event', async () => {
    const response = await request(app.getHttpServer())
      .post(capturePath(CAPTURE_TOKEN))
      .set('Content-Type', 'text/plain')
      .send(oversizedBody)
    expect(response.status).toBe(413)
    expect(response.body.message).toBe('Payload too large')
    const eventCount = await prisma.webhookEvent.count()
    expect(eventCount).toBe(0)
  })
  it('accepts a request body of exactly 1 MiB', async () => {
    const response = await request(app.getHttpServer())
      .post(capturePath(CAPTURE_TOKEN))
      .set('Content-Type', 'text/plain')
      .send(maxSizedBody)
    expect(response.status).toBe(200)
    const event = await prisma.webhookEvent.findFirstOrThrow()
    const eventCount = await prisma.webhookEvent.count()
    expect(eventCount).toBe(1)
    expect(event.bodySizeBytes).toBe(MAX_BODY_SIZE_BYTES)
  })
  it('stores exact JSON bytes and request metadata', async () => {
    const rawJson = `{
                "second": 2,
                "first": 1
              }`
    const response = await request(app.getHttpServer())
      .post(capturePath(CAPTURE_TOKEN) + '?source=test%20value')
      .set('Content-Type', 'application/json')
      .send(rawJson)
    expect(response.status).toBe(200)
    const event = await prisma.webhookEvent.findFirstOrThrow()
    expect(event.method).toBe('POST')
    expect(event.path).toBe(capturePath(CAPTURE_TOKEN))
    expect(event.rawQuery).toBe('source=test%20value')
    expect(event.contentType).toBe('application/json')
    expect(event.bodyText).toBe(rawJson)
    expect(event.bodySizeBytes).toBe(Buffer.byteLength(rawJson))
    expect(Buffer.from(event.rawBody).equals(Buffer.from(rawJson))).toBe(true)
    expect(event.sourceIp).toEqual(expect.any(String))
    expect(event.receivedAt).toEqual(expect.any(Date))
  })
  it('stores a plain text body', async () => {
    const rawText = 'hallo'
    const response = await request(app.getHttpServer())
      .post(capturePath(CAPTURE_TOKEN))
      .set('Content-Type', 'text/plain')
      .send(rawText)
    expect(response.status).toBe(200)
    const event = await prisma.webhookEvent.findFirstOrThrow()
    expect(event.contentType).toBe('text/plain')
    expect(event.bodyText).toBe(rawText)
    expect(Buffer.from(event.rawBody).equals(Buffer.from(rawText))).toBe(true)
    expect(event.bodySizeBytes).toBe(Buffer.byteLength(rawText))
  })
  it('stores invalid JSON without a parsing error', async () => {
    const invalidJson = `{
                "broken":
              }`
    const response = await request(app.getHttpServer())
      .post(capturePath(CAPTURE_TOKEN))
      .set('Content-Type', 'application/json')
      .send(invalidJson)
    expect(response.status).toBe(200)
    const event = await prisma.webhookEvent.findFirstOrThrow()
    expect(event.contentType).toBe('application/json')
    expect(event.bodyText).toBe(invalidJson)
    expect(Buffer.from(event.rawBody).equals(Buffer.from(invalidJson))).toBe(true)
    expect(event.bodySizeBytes).toBe(Buffer.byteLength(invalidJson))
  })

  it('stores empty body', async () => {
    const response = await request(app.getHttpServer()).post(capturePath(CAPTURE_TOKEN))
    expect(response.status).toBe(200)
    const event = await prisma.webhookEvent.findFirstOrThrow()
    expect(event.contentType).toBe(null)
    expect(event.bodySizeBytes).toBe(0)
    expect(event.bodyText).toBe('')
    expect(Buffer.from(event.rawBody).equals(Buffer.from(''))).toBe(true)
  })
  it('stores invalid UTF-8 body', async () => {
    const invalidBody = Buffer.from([0xff, 0xfe])
    const response = await request(app.getHttpServer())
      .post(capturePath(CAPTURE_TOKEN))
      .set('Content-Type', 'application/octet-stream')
      .send(invalidBody)
    expect(response.status).toBe(200)
    const event = await prisma.webhookEvent.findFirstOrThrow()
    expect(event.contentType).toBe('application/octet-stream')
    expect(event.bodyText).toBe(null)
    expect(event.bodySizeBytes).toBe(Buffer.byteLength(invalidBody))
    expect(Buffer.from(event.rawBody).equals(invalidBody)).toBe(true)
  })

  afterAll(async () => {
    await app.close()
  })
})
