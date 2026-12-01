import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Proxy runs at the network boundary: keep it self-contained (no shared
// modules/globals) per the Next.js proxy docs.

function allowedOriginHosts(request: NextRequest, host: string): Set<string> {
  const hosts = new Set<string>([host]);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (siteUrl) {
    try {
      hosts.add(new URL(siteUrl).host);
    } catch {
      // Ignore a malformed NEXT_PUBLIC_SITE_URL here; the origin check
      // below still enforces the request host.
    }
  }
  return hosts;
}

export function proxy(request: NextRequest) {
  const host = request.headers.get('host') || request.nextUrl.host;

  // 1. Enforce HTTPS in Production (301 Permanent Redirect)
  const proto = request.headers.get('x-forwarded-proto');
  if (process.env.NODE_ENV === 'production' && proto === 'http') {
    const httpsUrl = new URL(request.nextUrl.pathname + request.nextUrl.search, `https://${host}`);
    return NextResponse.redirect(httpsUrl, { status: 301 });
  }

  const { pathname } = request.nextUrl;

  // 2. CORS & CSRF Protection on API endpoints
  if (pathname.startsWith('/api')) {
    const origin = request.headers.get('origin');
    const secFetchSite = request.headers.get('sec-fetch-site');
    const allowedHosts = allowedOriginHosts(request, host);

    let originHost: string | null = null;
    let originMalformed = false;
    if (origin) {
      try {
        originHost = new URL(origin).host;
      } catch {
        originMalformed = true;
      }
    }
    const isAllowedOrigin = originHost !== null && allowedHosts.has(originHost);

    // Handle OPTIONS Preflight. SECURITY FIX: the previous code
    // reflected ANY Origin back as Access-Control-Allow-Origin,
    // letting any website make credentialed-looking cross-origin
    // requests. Only allowlisted origins get CORS headers now.
    if (request.method === 'OPTIONS') {
      const response = new NextResponse(null, { status: 204 });
      response.headers.set('Vary', 'Origin');
      if (isAllowedOrigin && origin) {
        response.headers.set('Access-Control-Allow-Origin', origin);
        response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        response.headers.set('Access-Control-Max-Age', '86400');
      }
      return response;
    }

    // CSRF Guard: on mutating requests, reject cross-site forged calls.
    // SECURITY FIX: this previously ran in production only, so
    // staging/dev deploys had no protection, and a missing Origin
    // header was treated as safe. It now runs in every environment
    // whenever the browser supplies Origin / Sec-Fetch-Site. Requests
    // without either header (non-browser clients, curl) still pass
    // this check and must be authorized by the route itself.
    const isMutating = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method);
    if (isMutating) {
      if (originMalformed) {
        return NextResponse.json({ error: 'Malformed Origin Header' }, { status: 400 });
      }
      if (secFetchSite === 'cross-site') {
        return NextResponse.json(
          { error: 'Security violation: Cross-site request rejected (CSRF Protection)' },
          { status: 403 }
        );
      }
      if (origin && !isAllowedOrigin) {
        return NextResponse.json(
          { error: 'Security violation: Unauthorized origin (CORS/CSRF Protection)' },
          { status: 403 }
        );
      }
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt, and public image assets
     */
    '/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
