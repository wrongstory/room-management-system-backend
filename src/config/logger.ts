import type { FastifyRequest } from 'fastify';
import { roomPinOperation } from '../lib/room-pin-diagnostic.js';

const sensitiveLogPaths = [
  '*.ROOM_PIN_TRANSFER_HMAC_SECRET', '*.ROOM_PIN_IMPORT_SPREADSHEET_ID', '*.previewToken', 'req.body.previewToken',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.bindingProof',
  'res.headers.set-cookie',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.temporaryPassword',
  '*.accessToken',
  '*.refreshToken',
  '*.bindingProof',
  '*.pin',
  '*.pinDigits',
  '*.observedPin',
  'req.body.observedPin',
  '*.credential',
  '*.guestName',
  '*.guest_name_encrypted',
  '*.phone',
  '*.phoneLookupHash',
  '*.phone_lookup_hash',
  '*.googleDriveRefreshToken',
  '*.GOOGLE_DRIVE_REFRESH_TOKEN',
  '*.GOOGLE_DRIVE_CLIENT_SECRET',
  '*.GOOGLE_DRIVE_ROOT_FOLDER_ID',
  '*.SUPABASE_SECRET_KEY',
  '*.RESERVATION_PII_KEY_BASE64',
  '*.RESERVATION_PII_KEYRING_JSON',
  '*.RESERVATION_GUEST_NAME_PEPPER',
  '*.PAYROLL_CURSOR_HMAC_SECRET',
  '*.NOTIFICATION_CURSOR_HMAC_SECRET',
  '*.INSPECTION_CURSOR_HMAC_SECRET',
  '*.endpoint','*.p256dh','*.auth','*.ciphertext','*.ciphertextBase64','*.nonce','*.nonceBase64','*.authTag','*.authTagBase64',
  '*.endpointDigest','*.sessionDigest','*.materialDigest','*.WEB_PUSH_SUBSCRIPTION_KEY_BASE64',
  '*.WEB_PUSH_SUBSCRIPTION_KEYRING_JSON','*.WEB_PUSH_BINDING_DIGEST_SECRET',
  '*.VAPID_PRIVATE_KEY','*.VAPID_KEYRING_JSON','*.NOTIFICATION_DELIVERY_INVOKE_SECRET'
  ,'*.ROOM_PIN_KEY_BASE64','*.ROOM_PIN_KEYRING_JSON'
] as const;

export function safeRequestLog(req: FastifyRequest): Record<string, unknown> {
  const operation = roomPinOperation(req.method, req.url);
  if (operation) return { operation };
  // Preserve Fastify's default request projection outside PIN commands.
  return { method: req.method, url: req.url, version: req.headers?.['accept-version'],
    host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort };
}

export function loggerOptions(level: string) {
  return {
    level,
    redact: {
      paths: [...sensitiveLogPaths],
      censor: '[REDACTED]'
    }
  };
}
