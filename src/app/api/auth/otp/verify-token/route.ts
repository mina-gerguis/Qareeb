import { NextResponse } from 'next/server';
import { getClientIp, recordIpAttempt } from '@/lib/ipRateLimit';
import { getOtpSecret, isVerificationTokenValid } from '@/lib/otp';

/**
 * Re-verify, server-side and at signup time, the token issued by
 * /api/auth/otp/verify. The signup form must call this before creating
 * the account: the client-side `isEmailVerified` flag alone proves
 * nothing, because the browser state that sets it is fully attacker
 * controlled.
 *
 * Limitation (by design, documented here): this cannot stop someone
 * calling Supabase Auth directly with the public anon key and skipping
 * this app's signup flow entirely. Full enforcement needs Supabase
 * email confirmation enabled for the project (Auth -> Providers ->
 * Email -> Confirm email), or a server-side signup endpoint that
 * creates the user with the service role after this check. Until one
 * of those is enabled, treat `email_verified` in profiles as a UI
 * claim, not a security boundary.
 */
export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateLimit = recordIpAttempt(clientIp, 'otp-verify-token', 10, 15 * 60 * 1000);
    if (rateLimit.blocked) {
      return NextResponse.json(
        { error: 'تم تجاوز الحد الأقصى لمحاولات التحقق. يرجى الانتظار 15 دقيقة.' },
        { status: 429 },
      );
    }

    const { email, verificationToken, expiresAt } = await request.json().catch(() => ({}));

    if (
      !email ||
      typeof email !== 'string' ||
      typeof verificationToken !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(verificationToken)
    ) {
      return NextResponse.json({ error: 'بيانات التحقق غير صالحة' }, { status: 400 });
    }

    let otpSecret: string;
    try {
      otpSecret = getOtpSecret();
    } catch {
      return NextResponse.json({ error: 'خطأ في إعدادات الأمان بالخادم' }, { status: 500 });
    }

    const valid = isVerificationTokenValid(
      email,
      verificationToken,
      Number(expiresAt),
      otpSecret,
    );

    if (!valid) {
      return NextResponse.json(
        { error: 'انتهت صلاحية تأكيد البريد الإلكتروني، يرجى تأكيد البريد مجدداً' },
        { status: 400 },
      );
    }

    return NextResponse.json({ success: true, valid: true });
  } catch (error: unknown) {
    const err = error as Error;
    console.error('Error verifying OTP token:', err);
    return NextResponse.json(
      { error: err.message || 'حدث خطأ أثناء التحقق من الرمز' },
      { status: 500 },
    );
  }
}
