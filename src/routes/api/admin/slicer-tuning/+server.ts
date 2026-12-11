import type { RequestHandler } from './$types';
import { isAuthenticated } from '$lib/server/auth';
import { getPrinters } from '$lib/server/printerStorage';
import { DEFAULT_SLICER_TUNING, type SlicerTuning } from '$lib/slicerTuning';
import {
    getSlicerTuningConfig,
    resetSlicerTuning,
    saveSlicerTuning,
} from '$lib/server/slicerTuningStorage';

function unauthorized() {
    return new Response(JSON.stringify({ success: false, message: 'Ikke autorisert' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
    });
}

export const GET: RequestHandler = async ({ cookies }) => {
    if (!isAuthenticated(cookies.get('session'))) return unauthorized();

    const config = getSlicerTuningConfig();
    const printers = getPrinters();
    return new Response(
        JSON.stringify({
            success: true,
            config,
            factoryDefaults: DEFAULT_SLICER_TUNING,
            printers,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' } },
    );
};

export const POST: RequestHandler = async ({ request, cookies }) => {
    if (!isAuthenticated(cookies.get('session'))) return unauthorized();

    let body: { tuning?: Partial<SlicerTuning>; targets?: string[]; applyToDefault?: boolean };
    try {
        body = await request.json();
    } catch {
        return new Response(JSON.stringify({ success: false, message: 'Ugyldig JSON' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    if (!body?.tuning || typeof body.tuning !== 'object') {
        return new Response(JSON.stringify({ success: false, message: 'Mangler tuning-data' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    const targets = Array.isArray(body.targets) ? body.targets : [];
    const applyToDefault = Boolean(body.applyToDefault);
    if (!applyToDefault && targets.length === 0) {
        return new Response(
            JSON.stringify({ success: false, message: 'Velg minst én skriver eller standardprofilen.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const config = saveSlicerTuning({
        tuning: body.tuning,
        targets,
        applyToDefault,
    });

    return new Response(JSON.stringify({ success: true, config }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
    });
};

export const DELETE: RequestHandler = async ({ request, cookies }) => {
    if (!isAuthenticated(cookies.get('session'))) return unauthorized();

    let body: { printer?: string; resetDefault?: boolean } = {};
    try {
        body = await request.json();
    } catch {
        // tom kropp er ok
    }

    const config = resetSlicerTuning({
        printer: typeof body.printer === 'string' ? body.printer.trim() : undefined,
        resetDefault: Boolean(body.resetDefault),
    });

    return new Response(JSON.stringify({ success: true, config }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
    });
};
