import type { RequestHandler } from '@sveltejs/kit';
import fs from 'fs';
import path from 'path';

function resolveUploadsDir(): string {
    if (fs.existsSync('/app/uploads')) return '/app/uploads';
    const local = path.resolve(process.cwd(), 'uploads');
    if (!fs.existsSync(local)) fs.mkdirSync(local, { recursive: true });
    return local;
}

export const GET: RequestHandler = async () => {
    const directoryPath = resolveUploadsDir();
    const files = fs.readdirSync(directoryPath);
    const stlFiles = files
        .filter((file: string) => file.toLowerCase().endsWith('.stl'))
        .map((file: string) => {
            const filePath = path.join(directoryPath, file);
            const stats = fs.statSync(filePath);

            return {
                name: file,
                createdDate: stats.mtime ? new Date(stats.mtime).toLocaleString('no-NO') : null,
                mtimeMs: stats.mtimeMs ?? 0,
                sizeBytes: stats.size ?? 0,
            };
        })
        .sort((a: { mtimeMs: number }, b: { mtimeMs: number }) => b.mtimeMs - a.mtimeMs);

    return new Response(JSON.stringify({ uploadedFiles: stlFiles }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
    });
};