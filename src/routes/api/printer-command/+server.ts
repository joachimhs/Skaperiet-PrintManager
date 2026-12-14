import type { RequestHandler } from './$types';
import { getPrinters } from '$lib/server/printerStorage';

type PrinterAction = 'preheat-pla' | 'cooldown' | 'resume';

const ACTION_SCRIPTS: Record<PrinterAction, { script: string; label: (name: string) => string }> = {
    'preheat-pla': {
        script: 'M104 S215\nM140 S65',
        label: (name) => `Forvarmer ${name} til PLA (215 °C / 65 °C).`,
    },
    cooldown: {
        script: 'M104 S0\nM140 S0',
        label: (name) => `Slo av varmen på ${name}.`,
    },
    resume: {
        script: 'M117\nRESUME',
        label: (name) => `Fortsetter utskrift på ${name}.`,
    },
};

export const POST: RequestHandler = async ({ request }) => {
    let body: { printer?: unknown; action?: unknown };
    try {
        body = await request.json();
    } catch {
        return new Response(
            JSON.stringify({ success: false, message: 'Ugyldig JSON-forespørsel.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const printerName = typeof body.printer === 'string' ? body.printer.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (!printerName || !(action in ACTION_SCRIPTS)) {
        return new Response(
            JSON.stringify({ success: false, message: 'Ugyldig skriver eller kommando.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const printer = getPrinters().find((p) => p.printer === printerName);
    if (!printer) {
        return new Response(
            JSON.stringify({ success: false, message: `Fant ikke skriveren «${printerName}».` }),
            { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const spec = ACTION_SCRIPTS[action as PrinterAction];
    const baseIp = printer.ip.trim().replace(/\/+$/, '');
    const url = `${baseIp.startsWith('http') ? baseIp : `http://${baseIp}`}/printer/gcode/script`;

    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ script: spec.script }),
            signal: AbortSignal.timeout(10_000),
        });

        if (!res.ok) {
            const detail = await res.text().catch(() => '');
            console.error(`Moonraker command failed on ${printer.printer} (${url}): HTTP ${res.status} ${detail}`);
            return new Response(
                JSON.stringify({
                    success: false,
                    message: `Skriveren ${printer.printer} avviste kommandoen (HTTP ${res.status}).`,
                }),
                { status: 502, headers: { 'Content-Type': 'application/json' } },
            );
        }

        return new Response(
            JSON.stringify({ success: true, message: spec.label(printer.printer) }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`Moonraker command error on ${printer.printer} (${url}): ${msg}`);
        return new Response(
            JSON.stringify({
                success: false,
                message: `Fikk ikke kontakt med ${printer.printer} (${msg}).`,
            }),
            { status: 502, headers: { 'Content-Type': 'application/json' } },
        );
    }
};
