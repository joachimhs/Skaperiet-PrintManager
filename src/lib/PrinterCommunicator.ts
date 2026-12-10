import {Mutex} from '$lib/Mutex';
import type {Printer} from "$lib/types/Printer";
import { exec } from 'child_process';
import path from 'path';
import fs from 'fs';

const sliceMutex = new Mutex();

export const slliceAndUpload = async  (filename: string, printer: Printer, profile: string, scale: number = 1.0): Promise<boolean> => {
    const gcodeFileName = await sliceSTL(filename, profile, scale);
    console.log(`G-code file created: ${gcodeFileName}. Uploading and starting print on ${printer.printer}`);
    return await uploadAndStartPrint(printer, gcodeFileName);

}
// Slicing function using PrusaSlicer CLI
const sliceSTL = (file : string, profile: string, scale: number = 1.0): Promise<string> => {
    return new Promise((resolve, reject) => {
        const fileNameWithoutExt = path.basename(file, path.extname(file));
        const safeScale = Math.min(3.0, Math.max(0.25, Number(scale) || 1.0));
        const gcodefileName = `${fileNameWithoutExt}.gcode`;
        console.log(`Slicing ${file} using ${profile} at scale ${safeScale}`);

        const scaleArg = safeScale !== 1.0 ? `--scale ${safeScale} ` : '';
        const command = `prusa-slicer --export-gcode --load /app/profiles/${profile} ${scaleArg}-g -o /app/uploads/${gcodefileName} /app/uploads/${file}`;
        console.log(`Executing: ${command}`);

        try {
            exec(command, (error, stdout, stderr) => {
                if (error) {
                    return reject(`Slicing error: ${error.message}`);
                }
                if (stderr) {
                    console.error(`Slicing stderr: ${stderr}`);
                }
                console.log(`Slicing stdout: ${stdout}`);
                resolve(gcodefileName);
            });
        } catch (error) {
            reject(error);
        }
    });
};

export interface UploadPrintResult {
    ok: boolean;
    error?: string;
}

function resolveUploadsDir(): string {
    if (fs.existsSync('/app/uploads')) return '/app/uploads';
    const local = path.resolve(process.cwd(), 'uploads');
    if (!fs.existsSync(local)) fs.mkdirSync(local, { recursive: true });
    return local;
}

// Upload G-code to printer via native fetch + FormData (no curl dependency)
export const uploadAndStartPrintDetailed = async (
    printer: Pick<Printer, 'printer' | 'ip'>,
    gcodefileName: string,
): Promise<UploadPrintResult> => {
    console.log(`Uploading and starting print on ${printer.printer} ip: ${printer.ip}`);

    const baseIp = printer.ip.trim().replace(/\/+$/, '');
    const url = `${baseIp.startsWith('http') ? baseIp : `http://${baseIp}`}/api/files/local`;
    const filePath = path.join(resolveUploadsDir(), path.basename(gcodefileName));

    try {
        const fileBuffer = await fs.promises.readFile(filePath);
        const form = new FormData();
        form.append(
            'file',
            new Blob([fileBuffer], { type: 'application/octet-stream' }),
            path.basename(gcodefileName),
        );
        form.append('select', 'true');
        form.append('print', 'true');

        console.log(`POST ${url} (${path.basename(gcodefileName)}, ${fileBuffer.byteLength} bytes)`);
        const response = await fetch(url, {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(30_000),
        });

        const bodyText = await response.text().catch(() => '');
        if (!response.ok) {
            const detail = `HTTP ${response.status} ${response.statusText}${bodyText ? `: ${bodyText.slice(0, 200)}` : ''}`;
            console.error(`Upload and print failed for ${printer.printer} (${url}): ${detail}`);
            return { ok: false, error: detail };
        }

        console.log(`File uploaded and print started on ${printer.printer}: ${gcodefileName}`);
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Upload and print error for ${printer.printer} (${url}): ${message}`);
        return { ok: false, error: message };
    }
};

export const uploadAndStartPrint = async (
    printer: Pick<Printer, 'printer' | 'ip'>,
    gcodefileName: string,
): Promise<boolean> => {
    const result = await uploadAndStartPrintDetailed(printer, gcodefileName);
    return result.ok;
};