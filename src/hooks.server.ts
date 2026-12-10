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

export const handle: Handle = async ({ event, resolve }) => {
    const origin = event.request.headers.get('origin');
    const isApi = event.url.pathname.startsWith('/api/');
    const isAllowed = Boolean(origin && isApi && isAllowedOrigin(origin));

    if (event.request.method === 'OPTIONS' && isAllowed && origin) {
        const headers = new Headers();
        applyCorsHeaders(headers, origin);
        return new Response(null, { status: 204, headers });
    }

    const response = await resolve(event);
    if (isAllowed && origin) {
        applyCorsHeaders(response.headers, origin);
    }
    return response;
};
