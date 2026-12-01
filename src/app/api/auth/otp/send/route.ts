import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { generateOtpEmailHtml } from '@/lib/emailTemplates';
import { getClientIp, recordIpAttempt } from '@/lib/ipRateLimit';
import { computeOtpHash, generateOtp, getOtpSecret } from '@/lib/otp';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    // Rate limit: max 4 OTP requests per 15-minute window
    const rateLimit = recordIpAttempt(clientIp, 'otp-send', 4, 15 * 60 * 1000);
    if (rateLimit.blocked) {
      return NextResponse.json(
        { error: 'تم تجاوز الحد الأقصى لطلب رموز التحقق. يرجى الانتظار 15 دقيقة قبل المحاولة مجدداً.' },
        { status: 429 }
      );
    }

    const { email } = await request.json().catch(() => ({}));

    if (
      !email ||
      typeof email !== 'string' ||
      email.length > 254 ||
      !EMAIL_REGEX.test(email.trim())
    ) {
      return NextResponse.json({ error: 'يرجى إدخال بريد إلكتروني صحيح' }, { status: 400 });
    }
    const normalizedEmail = email.toLowerCase().trim();

    let otpSecret: string;
    try {
      otpSecret = getOtpSecret();
    } catch {
      return NextResponse.json(
        { error: 'خطأ في إعدادات الأمان بالخادم. يرجى التواصل مع الإدارة.' },
        { status: 500 }
      );
    }

    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    const otp = generateOtp();
    // Expiry: 10 minutes from now
    const expiresAt = Date.now() + 10 * 60 * 1000;

    const hash = computeOtpHash(normalizedEmail, otp, expiresAt, otpSecret);

    if (!smtpUser || !smtpPass) {
      // Development only: log the OTP server-side so local testing can
      // continue without SMTP. The code is NEVER returned in the response;
      // returning it would leak it to anyone who can call this endpoint
      // whenever NODE_ENV is misconfigured.
      if (process.env.NODE_ENV === 'development') {
        console.warn(
          `[DEV MODE] SMTP not configured. OTP for ${normalizedEmail}: ${otp} (see server logs only)`,
        );
        return NextResponse.json({
          success: true,
          hash,
          expiresAt,
          message: 'تم توليد رمز التحقق (وضع التطوير) — راجع سجلات الخادم للحصول على الكود',
        });
      }

      return NextResponse.json({
        error: 'لم يتم العثور على إعدادات البريد SMTP في الخادم. يرجى إضافة متغيرات SMTP (SMTP_USER و SMTP_PASS) في لوحة تحكم الاستضافة (Vercel).'
      }, { status: 500 });
    }

    // Configure transporter
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp-relay.brevo.com',
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      secure: process.env.SMTP_PORT === '465',
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
      tls: {
        rejectUnauthorized: process.env.NODE_ENV === 'production'
      }
    });

    const senderEmail = process.env.SMTP_FROM || smtpUser;

    const mailOptions = {
      from: `"قريب - تأكيد الحساب" <${senderEmail}>`,
      to: normalizedEmail,
      subject: `رمز تأكيد حسابك: ${otp} - قريب`,
      text: `رمز التحقق الخاص بك هو: ${otp}\nهذا الرمز صالح لمدة 10 دقائق فقط لإكمال تسجيل حسابك في قريب. لا تشاركه مع أي شخص.`,
      html: generateOtpEmailHtml({
        otp,
        email: normalizedEmail,
      }),
    };

    try {
      await transporter.sendMail(mailOptions);
    } catch (mailError: unknown) {
      const errMsg = mailError instanceof Error ? mailError.message : '';
      const isBrevoNotActivated = errMsg.includes('502') || errMsg.toLowerCase().includes('not yet activated');
      const isBrevoUnauthorizedIp = errMsg.includes('525') || errMsg.toLowerCase().includes('unauthorized ip');
      const isBrevoAuthFailed = errMsg.includes('535') || errMsg.toLowerCase().includes('authentication failed');

      let prodErrorMsg = errMsg || 'فشل في إرسال البريد الإلكتروني. يرجى المحاولة لاحقاً.';

      if (isBrevoUnauthorizedIp) {
        prodErrorMsg = 'تم رفض الاتصال من Brevo بسبب تقييد عنوان الـ IP (525 Unauthorized IP). يرجى إزالة قيود الـ IP من حساب Brevo.';
      } else if (isBrevoAuthFailed) {
        prodErrorMsg = 'فشل تسجيل الدخول في خادم البريد Brevo SMTP (535 Authentication failed). تأكد من صحة المفتاح والمستخدم.';
      } else if (isBrevoNotActivated) {
        prodErrorMsg = 'حساب إرسال البريد (Brevo SMTP) غير مفعّل بعد. يرجى تفعيله من لوحة تحكم Brevo أو مراسلة الدعم لتفعيله.';
      }

      console.error('Error sending OTP email via SMTP:', mailError);

      // Development only: log the OTP server-side (never in the response).
      if (process.env.NODE_ENV === 'development') {
        console.warn(
          `[DEV MODE] SMTP delivery failed (${errMsg}). OTP for ${normalizedEmail}: ${otp} (see server logs only)`,
        );
        return NextResponse.json({
          success: true,
          hash,
          expiresAt,
          message: 'تم توليد رمز التحقق (وضع التطوير) — راجع سجلات الخادم للحصول على الكود',
        });
      }

      return NextResponse.json({
        error: prodErrorMsg
      }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      hash,
      expiresAt,
      message: 'تم إرسال رمز التحقق بنجاح إلى بريدك الإلكتروني'
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error('Error sending OTP email:', err);
    return NextResponse.json({
      error: err.message || 'فشل في إرسال البريد الإلكتروني. يرجى المحاولة لاحقاً.'
    }, { status: 500 });
  }
}
