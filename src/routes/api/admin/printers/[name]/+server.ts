import type { RequestHandler } from './$types';
import { isAuthenticated } from '$lib/server/auth';
import { updatePrinter, deletePrinter } from '$lib/server/printerStorage';

export const PUT: RequestHandler = async ({ request, cookies, params }) => {
    const token = cookies.get('session');
    if (!isAuthenticated(token)) {
        return new Response(JSON.stringify({ success: false, message: 'Ikke autorisert' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    const updates = await request.json();
    try {
        const printers = updatePrinter(params.name, updates);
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

export const DELETE: RequestHandler = async ({ cookies, params }) => {
    const token = cookies.get('session');
    if (!isAuthenticated(token)) {
        return new Response(JSON.stringify({ success: false, message: 'Ikke autorisert' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    try {
        const printers = deletePrinter(params.name);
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
