import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { getConfig } from "@/lib/config";

// Device credentials (CLAUDE.md section 7, NFR-02). Pairing codes and device
// tokens are stored only as HMAC-SHA256 under DEVICE_TOKEN_HMAC_KEY, so a
// database leak alone does not let anyone pair or impersonate a device.

// No 0/O, 1/I/L: codes are read off a screen and typed on a tablet.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 6;

export function generatePairingCode(): string {
  let code = "";
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

// Accepts what people type: lower case, spaces, dashes.
export function normalizePairingCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

// Token = "<prefix>.<secret>". The prefix is not secret and is only an index.
export function generateDeviceToken(): { token: string; prefix: string } {
  const prefix = randomBytes(9).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  return { token: `${prefix}.${secret}`, prefix };
}

export function tokenPrefixOf(token: string): string | null {
  const match = /^([A-Za-z0-9_-]{12})\.[A-Za-z0-9_-]{43}$/.exec(token);
  return match?.[1] ?? null;
}

function hmacKey(): Buffer {
  return Buffer.from(getConfig().DEVICE_TOKEN_HMAC_KEY, "base64");
}

export function hmac(value: string): string {
  return createHmac("sha256", hmacKey()).update(value).digest("hex");
}

export function hmacMatches(value: string, expectedHex: string): boolean {
  const actual = Buffer.from(hmac(value), "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
