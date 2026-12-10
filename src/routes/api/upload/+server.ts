import type { RequestHandler } from './$types';
import path from 'path';
import fs from 'fs';
import {slliceAndUpload} from "$lib/PrinterCommunicator";
import {sanitizeFilename} from "$lib/sanitizeFilename";


export const POST: RequestHandler = async ({ request, url }) => {
    let formData = await request.formData();
    let file = formData.get('file');
    const profile = formData.get('profile') ? formData.get('profile') : null;
    let printer = formData.get('printer') ? JSON.parse(<string>formData.get('printer')) : null;
    const scaleRaw = formData.get('scale');
    const scale = scaleRaw ? Math.min(3.0, Math.max(0.25, parseFloat(<string>scaleRaw))) : 1.0;

    if (!file || !profile || !printer) {
        return new Response(JSON.stringify({ success: false, message: 'File upload failed' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    //cast file to an actual File object
    const fileObj = file as File;
    const filename = sanitizeFilename(fileObj.name);

    //save the file to disk
    const buffer = new Uint8Array(await fileObj.arrayBuffer());
    const filePath = path.join('/app/uploads', filename);

    // Write the file to the disk
    fs.writeFileSync(filePath, buffer);

    try {
        let sliceAndUploadSuccess = await slliceAndUpload(filename, printer, profile as string, scale);

        return new Response(JSON.stringify({ success: sliceAndUploadSuccess}), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    } catch (error) {
        console.error(`Slice and upload failed: ${error}`);
        return new Response(JSON.stringify({ success: false, message: `Slice and upload failed: ${error}` }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' }
        });
    }
};


