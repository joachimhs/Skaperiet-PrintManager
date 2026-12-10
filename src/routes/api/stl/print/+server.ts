import { error } from '@sveltejs/kit';
import fs from 'fs';
import path from 'path';
import type { RequestHandler } from './$types';
import {slliceAndUpload} from "$lib/PrinterCommunicator";

export const POST: RequestHandler = async ({ request, url }) => {
    const { filename, profile, printer, scale } = await request.json();

    const safeScale = scale ? Math.min(3.0, Math.max(0.25, Number(scale))) : 1.0;
    console.log('slicing previous file: ', filename, 'scale:', safeScale);
    let sliceAndUploadSuccess = await slliceAndUpload(filename, printer, profile, safeScale);

    return new Response(JSON.stringify({ success: sliceAndUploadSuccess}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
    });
};
