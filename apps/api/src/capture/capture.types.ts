export interface CaptureAcknowledgement {
  received: true
}

export interface CaptureRequestData {
  method: string
  path: string
  rawQuery: string
  headers: Record<string, string | string[]>
  contentType: string | null
  sourceIp: string | null
  bodyText: string | null
  rawBody: Buffer
  bodySizeBytes: number
  receivedAt: Date
}
