import type { Handle } from '@sveltejs/kit';

const DEFAULT_ORIGINS = [
    'https://skaperiet.no',
    'https://www.skaperiet.no',
    'https://dev.skaperiet.no',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
];

function isAllowedOrigin(origin: string): boolean {
    const raw = process.env.CORS_ALLOWED_ORIGINS;
    if (raw) {
        return raw
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
            .includes(origin);
    }
    return DEFAULT_ORIGINS.includes(origin);
}

function applyCorsHeaders(headers: Headers, origin: string) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
    // Påkrevd av Chrome/Edge når en HTTPS-side (skaperiet.no) kaller en lokal
    // tjeneste på Skaperiets nettverk (Private Network Access).
    headers.set('Access-Control-Allow-Private-Network', 'true');
}

const FORM_CONTENT_TYPES = new Set([
    'application/x-www-form-urlencoded',
    'multipart/form-data',
    'text/plain',
]);

export const handle: Handle = async ({ event, resolve }) => {
    const origin = event.request.headers.get('origin');
    const isApi = event.url.pathname.startsWith('/api/');
    const isSameOrigin = !origin || origin === event.url.origin;
    const isAllowedCrossOrigin = Boolean(origin && isApi && isAllowedOrigin(origin));

    if (event.request.method === 'OPTIONS' && isAllowedCrossOrigin && origin) {
        const headers = new Headers();
        applyCorsHeaders(headers, origin);
        return new Response(null, { status: 204, headers });
    }

    // Erstatning for SvelteKits standard csrf.checkOrigin: blokkerer ukjente
    // cross-site POST/PUT/PATCH/DELETE-skjemaer, men tillater eksplisitt
    // hvitelistede origins (skaperiet.no / dev.skaperiet.no) mot /api/*.
    if (
        !isSameOrigin &&
        !isAllowedCrossOrigin &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(event.request.method)
    ) {
        const contentType = (event.request.headers.get('content-type') || '')
            .split(';', 1)[0]
            .trim()
            .toLowerCase();
        if (FORM_CONTENT_TYPES.has(contentType)) {
            return new Response('Cross-site POST form submissions are forbidden', {
                status: 403,
            });
        }
    }

    const response = await resolve(event);
    if (isAllowedCrossOrigin && origin) {
        applyCorsHeaders(response.headers, origin);
    }
    return response;
};
