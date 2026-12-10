import type { RequestHandler } from './$types';
import { isAuthenticated } from '$lib/server/auth';
import { addPrinter } from '$lib/server/printerStorage';

export const POST: RequestHandler = async ({ request, cookies }) => {
    const token = cookies.get('session');
    if (!isAuthenticated(token)) {
        return new Response(JSON.stringify({ success: false, message: 'Ikke autorisert' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    const { printer, ip, number } = await request.json();
    if (!printer || !ip) {
        return new Response(JSON.stringify({ success: false, message: 'Navn og IP er påkrevd' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    try {
        const printers = addPrinter({ printer, ip, number });
        return new Response(JSON.stringify({ success: true, printers }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    } catch (error) {
        return new Response(JSON.stringify({ success: false, message: (error as Error).message }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
        });
    }
};
