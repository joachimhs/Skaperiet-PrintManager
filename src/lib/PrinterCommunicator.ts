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

// Upload G-code to printer
export const uploadAndStartPrint = (printer: Pick<Printer, 'printer' | 'ip'>, gcodefileName: string): Promise<boolean> => {
    console.log(`Uploading and starting print on ${printer.printer} ip: ${printer.ip}`)

    let url = `${printer.ip}/api/files/local`;
    if (!url.startsWith("http")) {
        url = `http://${url}`;
    }

    const command = `curl -X POST -H "Content-Type: multipart/form-data" -F "file=@/app/uploads/${gcodefileName}" -F "select=true" -F "print=true" ${url}`;
    console.log(`Executing: ${command}`);

    return new Promise((resolve) => {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                console.error(`Upload and print error: ${error.message}`);
                resolve(false);
                return;
            }
            if (stderr) {
                console.error(`Upload and print stderr: ${stderr}`);
            }
            console.log(`Upload and print stdout: ${stdout}`);
            resolve(true);
        });
    });

    /*const fileStream = fs.createReadStream('/app/uploads/' + gcodefileName);

    const form : FormData = new FormData();
    form.append('file', fileStream);
    form.append('select', 'true');  // Automatically select the file after upload
    form.append('print', 'true');   // Start the print immediately after selecting

    console.log(form);

    try {
        // Upload the G-code file and start the print
        console.log(`Uploading ${gcodefileName} to ${printer.printer} on ip ${printer.ip} to ${url}`);
        const uploadResponse = await fetch(url, {
            method: 'POST',
            body: form,
            headers: {
                "Content-Type": "multipart/form-data"
            }
        });

        if (!uploadResponse.ok) {
            console.log(uploadResponse);
            throw new Error(`Failed to upload and start print: ${uploadResponse.statusText}`);
        }

        console.log(`File uploaded and print started: ${gcodefileName}`);
        return uploadResponse;
    } catch (error) {
        console.error(`Upload and print error: ${error.message}`);
        throw error;
    }*/
};