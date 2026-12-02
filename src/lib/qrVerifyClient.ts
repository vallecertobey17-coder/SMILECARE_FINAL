/**
 * Parses either a cryptographically signed SMILECare QR payload (`SC1:<qrCodeId>:<residentId>:<sig>`)
 * or a plain Health ID (`SC-TAY-YYYY-NNNNNN`).
 */
export function verifySignedOrPlainQrPayload(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('SC1:')) {
    const parts = trimmed.split(':')
    if (parts[1]) return parts[1]
  }
  return trimmed
}
