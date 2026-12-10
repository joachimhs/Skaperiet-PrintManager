import type { RequestHandler } from './$types';
import fs from 'fs';
import path from 'path';
import { getPrinters } from '$lib/server/printerStorage';
import { uploadAndStartPrintDetailed } from '$lib/PrinterCommunicator';
import { sanitizeFilename } from '$lib/sanitizeFilename';

function resolveUploadsDir(): string {
    if (fs.existsSync('/app/uploads')) return '/app/uploads';
    const local = path.resolve(process.cwd(), 'uploads');
    if (!fs.existsSync(local)) fs.mkdirSync(local, { recursive: true });
    return local;
}

/**
 * Tar imot ferdig slicet G-kode (f.eks. fra Akse med in-browser three-slicer)
 * og starter utskriften direkte på valgt skriver via Moonraker.
 * Valgfri `stl`-fil lagres også i uploads/ slik at modellen kan skrives ut på nytt senere.
 */
export const POST: RequestHandler = async ({ request }) => {
    const formData = await request.formData();
    const gcodeEntry = formData.get('gcode');
    const printerName = formData.get('printer');
    const filenameRaw = formData.get('filename');
    const stlEntry = formData.get('stl');

    if (!gcodeEntry || typeof printerName !== 'string' || !printerName.trim()) {
        return new Response(
            JSON.stringify({ success: false, message: 'Mangler G-kode eller valgt skriver.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const printer = getPrinters().find((p) => p.printer === printerName.trim());
    if (!printer) {
        return new Response(
            JSON.stringify({ success: false, message: `Fant ikke skriveren «${printerName}».` }),
            { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const rawName =
        typeof filenameRaw === 'string' && filenameRaw.trim()
            ? filenameRaw.trim()
            : gcodeEntry instanceof File && gcodeEntry.name
              ? gcodeEntry.name
              : `akse-${Date.now()}.gcode`;
    const baseName = sanitizeFilename(rawName.replace(/\.(gcode|stl)$/i, ''));
    const gcodeFilename = `${baseName}.gcode`;
    const uploadsDir = resolveUploadsDir();

    const gcodeBytes =
        gcodeEntry instanceof File
            ? new Uint8Array(await gcodeEntry.arrayBuffer())
            : new TextEncoder().encode(String(gcodeEntry));
    fs.writeFileSync(path.join(uploadsDir, gcodeFilename), gcodeBytes);

    if (stlEntry instanceof File && stlEntry.size > 0) {
        const stlBytes = new Uint8Array(await stlEntry.arrayBuffer());
        fs.writeFileSync(path.join(uploadsDir, `${baseName}.stl`), stlBytes);
    }

    try {
        const result = await uploadAndStartPrintDetailed(printer, gcodeFilename);
        return new Response(
            JSON.stringify({
                success: result.ok,
                filename: gcodeFilename,
                message: result.ok
                    ? `Utskriften er sendt til ${printer.printer}!`
                    : `Kunne ikke sende G-kode til ${printer.printer}${result.error ? ` (${result.error})` : ''}.`,
            }),
            { status: result.ok ? 200 : 502, headers: { 'Content-Type': 'application/json' } },
        );
    } catch (error) {
        console.error('print-gcode failed:', error);
        return new Response(
            JSON.stringify({ success: false, message: `Feil ved oppstart av utskrift: ${error}` }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
        );
    }
};
