import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service.js'
import type { CaptureAcknowledgement, CaptureRequestData } from './capture.types.js'

@Injectable()
export class CaptureService {
  constructor(private readonly prismaService: PrismaService) {}
  async capture(token: string, captureData: CaptureRequestData): Promise<CaptureAcknowledgement> {
    const endpoint = await this.prismaService.webhookEndpoint.findUnique({
      where: {
        captureToken: token,
      },
      select: {
        id: true,
      },
    })
    if (!endpoint) {
      throw new NotFoundException('Webhook endpoint not found')
    }

    await this.prismaService.webhookEvent.create({
      data: {
        endpointId: endpoint.id,
        method: captureData.method,
        path: captureData.path,
        rawQuery: captureData.rawQuery,
        headers: captureData.headers,
        contentType: captureData.contentType,
        sourceIp: captureData.sourceIp,
        rawBody: Uint8Array.from(captureData.rawBody),
        bodyText: captureData.bodyText,
        bodySizeBytes: captureData.bodySizeBytes,
        receivedAt: captureData.receivedAt,
      },
    })

    return {
      received: true,
    }
  }
}
