import type { RequestHandler } from './$types';
import { login } from '$lib/server/auth';

export const POST: RequestHandler = async ({ request }) => {
    const { password } = await request.json();

    if (!password) {
        return new Response(JSON.stringify({ success: false, message: 'Passord er påkrevd' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    const token = login(password);
    if (!token) {
        return new Response(JSON.stringify({ success: false, message: 'Feil passord' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: {
            'Content-Type': 'application/json',
            'Set-Cookie': `session=${token}; Path=/; HttpOnly; SameSite=Strict`
        }
    });
};
