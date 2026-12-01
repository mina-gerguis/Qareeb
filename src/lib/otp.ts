import crypto from "crypto";

/**
 * Server-only OTP helpers. Shared by the send / verify / verify-token
 * Route Handlers so the secret handling cannot drift between them.
 *
 * SECURITY RULES (do not weaken them for convenience):
 * - The HMAC secret is OTP_SECRET only. It must never fall back to
 *   SUPABASE_SERVICE_ROLE_KEY: that key already bypasses RLS, and
 *   reusing it as an OTP secret means anyone who learns one secret
 *   learns both, and rotating one forces rotating the other.
 * - There is no hardcoded secret. In production a missing or short
 *   OTP_SECRET is a startup/configuration error. In development only,
 *   an ephemeral secret is generated per server process so local
 *   testing works without a predictable, committed secret; OTPs from
 *   one dev process will not verify in another.
 * - OTPs are generated with crypto.randomInt, never Math.random.
 * - OTPs are never returned to the browser. In development the code
 *   is logged server-side only; the API response must not contain it.
 */

const MIN_SECRET_LENGTH = 32;

declare global {
  // eslint-disable-next-line no-var
  var __qareebDevOtpSecret: string | undefined;
}

function getDevEphemeralSecret(): string {
  if (!globalThis.__qareebDevOtpSecret) {
    globalThis.__qareebDevOtpSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.__qareebDevOtpSecret;
}

export function getOtpSecret(): string {
  const secret = process.env.OTP_SECRET;
  if (secret) {
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `OTP_SECRET must be at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    return secret;
  }
  if (process.env.NODE_ENV === "development") {
    return getDevEphemeralSecret();
  }
  throw new Error("Missing server secret configuration (OTP_SECRET)");
}

export function generateOtp(): string {
  // 6 digits, uniformly distributed, cryptographically random.
  return crypto.randomInt(100000, 1000000).toString();
}

export function computeOtpHash(
  email: string,
  otp: string,
  expiresAt: number,
  secret: string,
): string {
  const hashData = `${email.toLowerCase().trim()}:${otp}:${expiresAt}`;
  return crypto.createHmac("sha256", secret).update(hashData).digest("hex");
}

export function computeVerificationToken(
  email: string,
  expiresAt: number,
  secret: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${email.toLowerCase().trim()}:verified:${expiresAt}`)
    .digest("hex");
}

/** Constant-time hex comparison; returns false (never throws) on malformed input. */
export function timingSafeHexEqual(a: string, b: string): boolean {
  try {
    const aBuffer = Buffer.from(a, "hex");
    const bBuffer = Buffer.from(b, "hex");
    if (aBuffer.length === 0 || aBuffer.length !== bBuffer.length) return false;
    return crypto.timingSafeEqual(aBuffer, bBuffer);
  } catch {
    return false;
  }
}

/**
 * Re-check a verification token issued by /api/auth/otp/verify, at signup
 * time. The token binds the email to the original OTP expiry; it is only
 * valid while that expiry is still in the future (plus 60s clock skew),
 * and the expiry itself must not be absurdly far ahead.
 */
export function isVerificationTokenValid(
  email: string,
  verificationToken: string,
  expiresAt: number,
  secret: string,
): boolean {
  if (!email || !verificationToken || !Number.isFinite(expiresAt)) return false;
  const now = Date.now();
  if (now > expiresAt + 60_000) return false;
  if (expiresAt - now > 10 * 60_000 + 60_000) return false;
  const expected = computeVerificationToken(email, expiresAt, secret);
  return timingSafeHexEqual(verificationToken, expected);
}
