import type { RequestHandler } from './$types';
import fs from 'fs';
import path from 'path';
import { buildStudentFilenameBase, sanitizeFilename } from '$lib/sanitizeFilename';

const MAX_STL_BYTES = 50 * 1024 * 1024; // 50 MB

function resolveUploadsDir(): string {
    if (fs.existsSync('/app/uploads')) return '/app/uploads';
    const local = path.resolve(process.cwd(), 'uploads');
    if (!fs.existsSync(local)) fs.mkdirSync(local, { recursive: true });
    return local;
}

/**
 * Tar imot en STL-fil (f.eks. sendt direkte fra Akse på skaperiet.no) med elevens
 * fornavn og prosjektnavn, saniterer filnavnet og lagrer den i uploads/ slik at
 * eleven kan finne den igjen under «Nylig innsendte filer» i PrintManager og starte utskrift.
 */
export const POST: RequestHandler = async ({ request }) => {
    const formData = await request.formData();
    const stlEntry = formData.get('stl') ?? formData.get('file');
    const firstNameRaw = formData.get('firstName');
    const projectNameRaw = formData.get('projectName');
    const filenameRaw = formData.get('filename');

    if (!(stlEntry instanceof File) || stlEntry.size === 0) {
        return new Response(
            JSON.stringify({ success: false, message: 'Mangler STL-fil.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
    }

    if (stlEntry.size > MAX_STL_BYTES) {
        return new Response(
            JSON.stringify({ success: false, message: 'STL-filen er for stor (maks 50 MB).' }),
            { status: 413, headers: { 'Content-Type': 'application/json' } },
        );
    }

    const firstName = typeof firstNameRaw === 'string' ? firstNameRaw.trim() : '';
    const projectName = typeof projectNameRaw === 'string' ? projectNameRaw.trim() : '';
    const explicitFilename = typeof filenameRaw === 'string' ? filenameRaw.trim() : '';

    let finalFilename: string;
    if (firstName || projectName) {
        const base = buildStudentFilenameBase(firstName, projectName, 'akse-modell');
        finalFilename = `${base}.stl`;
    } else if (explicitFilename) {
        const base = sanitizeFilename(explicitFilename.replace(/\.stl$/i, ''));
        finalFilename = `${base}.stl`;
    } else {
        const fallbackBase = sanitizeFilename((stlEntry.name || 'akse-modell').replace(/\.stl$/i, ''));
        finalFilename = `${fallbackBase}.stl`;
    }

    const uploadsDir = resolveUploadsDir();
    const bytes = new Uint8Array(await stlEntry.arrayBuffer());
    const targetPath = path.join(uploadsDir, finalFilename);
    fs.writeFileSync(targetPath, bytes);

    return new Response(
        JSON.stringify({
            success: true,
            filename: finalFilename,
            sizeBytes: bytes.byteLength,
            uploadedAt: new Date().toISOString(),
            message: `Filen «${finalFilename}» er lastet opp til PrintManager.`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
};
