import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getClientIp, recordIpAttempt } from '@/lib/ipRateLimit';

/**
 * Resolve a Google Maps / Google short link to the coordinates embedded
 * in its final URL.
 *
 * SECURITY: the previous version fetched ANY caller-supplied URL with
 * redirect: 'follow' — a textbook SSRF. Anyone could make the server
 * request internal addresses (e.g. cloud metadata endpoints) or use
 * it as an open proxy. This version:
 * - requires an authenticated admin (the only caller is the admin
 *   places editor, which now sends its Supabase session token),
 * - only follows Google Maps hosts, resolving redirects manually so a
 *   short link cannot redirect the server to an arbitrary host,
 * - never reads the response body (only the final URL is needed),
 * - times out after 5s and rate-limits per IP.
 */

const ALLOWED_HOSTS = new Set([
  'google.com',
  'www.google.com',
  'maps.google.com',
  'maps.app.goo.gl',
  'goo.gl',
]);

function isAllowedUrl(value: URL): boolean {
  return (
    value.protocol === 'https:' &&
    !value.username &&
    !value.password &&
    ALLOWED_HOSTS.has(value.hostname.toLowerCase())
  );
}

function parseCoordinates(finalUrl: string): { latitude: number; longitude: number } | null {
  const markerMatch = finalUrl.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (markerMatch) {
    return {
      latitude: parseFloat(markerMatch[1]),
      longitude: parseFloat(markerMatch[2]),
    };
  }
  const viewportMatch = finalUrl.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (viewportMatch) {
    return {
      latitude: parseFloat(viewportMatch[1]),
      longitude: parseFloat(viewportMatch[2]),
    };
  }
  return null;
}

export async function GET(request: Request) {
  try {
    // Admin-only: require a Supabase session token.
    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token || !supabase) {
      return NextResponse.json({ error: 'غير مصرح بالوصول' }, { status: 401 });
    }
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return NextResponse.json({ error: 'جلسة المستخدم غير صالحة' }, { status: 401 });
    }
    const { data: profile } = await supabase
      .from('profiles')
      .select('is_admin')
      .eq('id', user.id)
      .maybeSingle();
    if (!profile?.is_admin) {
      return NextResponse.json({ error: 'غير مصرح لك: هذه العملية مخصصة للمسؤولين فقط' }, { status: 403 });
    }

    const clientIp = getClientIp(request);
    const rateLimit = recordIpAttempt(clientIp, 'extract-location', 20, 5 * 60 * 1000);
    if (rateLimit.blocked) {
      return NextResponse.json({ error: 'تم تجاوز الحد الأقصى للطلبات مؤقتاً' }, { status: 429 });
    }

    const { searchParams } = new URL(request.url);
    const rawUrl = searchParams.get('url');

    if (!rawUrl || rawUrl.length > 2048) {
      return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 });
    }

    let current: URL;
    try {
      current = new URL(rawUrl);
    } catch {
      return NextResponse.json({ error: 'Invalid url parameter' }, { status: 400 });
    }
    if (!isAllowedUrl(current)) {
      return NextResponse.json(
        { error: 'Only Google Maps links (google.com/maps, maps.app.goo.gl, goo.gl) are allowed' },
        { status: 400 },
      );
    }

    // Resolve redirects manually, one hop at a time, each hop re-checked
    // against the allowlist. HEAD avoids downloading the target page.
    let finalUrl = current.href;
    for (let hop = 0; hop < 5; hop += 1) {
      const response = await fetch(current.href, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      // Do not consume the body of a HEAD response; just release it.
      await response.body?.cancel().catch(() => undefined);
      finalUrl = response.url || current.href;

      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        const next = new URL(location, current.href);
        if (!isAllowedUrl(next)) {
          return NextResponse.json(
            { error: 'Redirect target is not an allowed Google Maps host' },
            { status: 400 },
          );
        }
        current = next;
        continue;
      }
      break;
    }

    const coords = parseCoordinates(finalUrl);
    if (!coords) {
      return NextResponse.json({ error: 'Could not find coordinates in the URL' }, { status: 404 });
    }

    return NextResponse.json({ ...coords, finalUrl });
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return NextResponse.json({ error: 'Timed out resolving the link' }, { status: 504 });
    }
    const message = error instanceof Error ? error.message : 'Failed to resolve link';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
