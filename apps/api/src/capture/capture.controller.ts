import {
  All,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  RawBody,
  Req,
  Res,
} from '@nestjs/common'
import { CaptureService } from './capture.service.js'
import type { Request, Response } from 'express'
import type { CaptureAcknowledgement, CaptureRequestData } from './capture.types.js'
import { TextDecoder } from 'node:util'

function decodeBodyText(rawBody: Buffer): string | null {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    return decoder.decode(rawBody)
  } catch {
    return null
  }
}

function getRawQuery(originalUrl: string): string {
  const queryStart = originalUrl.indexOf('?')
  if (queryStart === -1) {
    return ''
  }
  return originalUrl.slice(queryStart + 1)
}

function normalizeHeaders(headers: Request['headers']): Record<string, string | string[]> {
  const normalizedHeaders: Record<string, string | string[]> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) {
      normalizedHeaders[key] = value
    }
  }
  return normalizedHeaders
}

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])

@Controller('hooks')
export class CaptureController {
  constructor(private readonly captureService: CaptureService) {}
  @All(':token')
  @HttpCode(HttpStatus.OK)
  async capture(
    @Param('token') token: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @RawBody() rawBody: Buffer | undefined,
  ): Promise<CaptureAcknowledgement> {
    if (!ALLOWED_METHODS.has(request.method)) {
      const allowHeader = Array.from(ALLOWED_METHODS).join(', ')
      response.setHeader('Allow', allowHeader)
      throw new HttpException('Method not allowed', HttpStatus.METHOD_NOT_ALLOWED)
    }

    const requestBody = rawBody ?? Buffer.alloc(0)
    const captureData: CaptureRequestData = {
      method: request.method,
      path: request.path,
      rawQuery: getRawQuery(request.originalUrl),
      headers: normalizeHeaders(request.headers),
      contentType: request.get('content-type') ?? null,
      sourceIp: request.ip ?? null,
      bodyText: decodeBodyText(requestBody),
      rawBody: requestBody,
      bodySizeBytes: requestBody.length,
      receivedAt: new Date(),
    }

    return this.captureService.capture(token, captureData)
  }
}
