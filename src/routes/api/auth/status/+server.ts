import type { RequestHandler } from './$types';
import { isAuthenticated } from '$lib/server/auth';

export const GET: RequestHandler = async ({ cookies }) => {
    const token = cookies.get('session');
    const authenticated = isAuthenticated(token);

    return new Response(JSON.stringify({ authenticated }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
    });
};
