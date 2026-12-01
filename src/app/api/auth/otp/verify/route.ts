import { NextResponse } from 'next/server';
import { getClientIp, recordIpAttempt, resetIpRateLimit } from '@/lib/ipRateLimit';
import {
  computeOtpHash,
  computeVerificationToken,
  getOtpSecret,
  timingSafeHexEqual,
} from '@/lib/otp';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    // Rate limit: max 5 attempts per 15-minute window. Note: this counts
    // every attempt (the previous "failed attempts only" comment was
    // inaccurate — the counter is incremented before verification).
    const rateLimit = recordIpAttempt(clientIp, 'otp-verify', 5, 15 * 60 * 1000);
    if (rateLimit.blocked) {
      return NextResponse.json(
        { error: 'تم حظر محاولات التحقق مؤقتاً لكثرة المحاولات الخاطئة. يرجى الانتظار 15 دقيقة.' },
        { status: 429 }
      );
    }

    const { email, otp, hash, expiresAt } = await request.json().catch(() => ({}));

    if (
      !email ||
      typeof email !== 'string' ||
      email.length > 254 ||
      !EMAIL_REGEX.test(email.trim()) ||
      !otp ||
      typeof hash !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(hash)
    ) {
      return NextResponse.json({ error: 'جميع الحقول مطلوبة لإتمام التحقق' }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const normalizedOtp = String(otp).trim();
    if (!/^\d{6}$/.test(normalizedOtp)) {
      return NextResponse.json({ error: 'رمز التحقق غير صحيح، يرجى التأكد وإعادة المحاولة' }, { status: 400 });
    }

    // Expiry is bound into the HMAC hash, but still validate it here:
    // reject expired codes and absurd far-future expiries outright.
    const expiryTimestamp = Number(expiresAt);
    if (
      !Number.isFinite(expiryTimestamp) ||
      Date.now() > expiryTimestamp ||
      expiryTimestamp - Date.now() > 10 * 60 * 1000 + 60_000
    ) {
      return NextResponse.json({ error: 'انتهت صلاحية رمز التحقق، يرجى طلب رمز جديد' }, { status: 400 });
    }

    let otpSecret: string;
    try {
      otpSecret = getOtpSecret();
    } catch {
      return NextResponse.json({ error: 'خطأ في إعدادات الأمان بالخادم' }, { status: 500 });
    }

    // Recompute the expected hash and compare in constant time.
    const expectedHash = computeOtpHash(normalizedEmail, normalizedOtp, expiryTimestamp, otpSecret);

    if (!timingSafeHexEqual(hash, expectedHash)) {
      return NextResponse.json({ error: 'رمز التحقق غير صحيح، يرجى التأكد وإعادة المحاولة' }, { status: 400 });
    }

    // Signed verification token for signup completion. It is only
    // meaningful because the signup flow re-checks it server-side
    // (see /api/auth/otp/verify-token); never trust the client-side
    // isEmailVerified flag on its own.
    const verificationToken = computeVerificationToken(normalizedEmail, expiryTimestamp, otpSecret);

    // Reset rate limit counter upon successful verification
    resetIpRateLimit(clientIp, 'otp-verify');

    return NextResponse.json({
      success: true,
      verified: true,
      verificationToken,
      message: 'تم تأكيد البريد الإلكتروني بنجاح'
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error('Error verifying email OTP:', err);
    return NextResponse.json({
      error: err.message || 'حدث خطأ أثناء التحقق من الرمز'
    }, { status: 500 });
  }
}
