import {type Writable, writable} from 'svelte/store';
import {get} from 'svelte/store';
import type {Printer} from "$lib/types/Printer";
import UploadedFile from "$lib/components/UploadedFile.svelte";
import type {PrinterProfile} from "$lib/types/PrinterProfile";

export const printers: Writable<Printer[]> = writable<Printer[]>([]);
export const uploadedFiles: Writable<UploadedFile[]> = writable<UploadedFile[]>([]);
export const printerProfiles: Writable<PrinterProfile[]> = writable<PrinterProfile[]>([]);

export const isAdmin: Writable<boolean> = writable<boolean>(false);

export async function checkAuthStatus(): Promise<boolean> {
    try {
        const response = await fetch('/api/auth/status');
        const data = await response.json();
        isAdmin.set(data.authenticated);
        return data.authenticated;
    } catch {
        isAdmin.set(false);
        return false;
    }
}

export async function adminLogin(password: string): Promise<{ success: boolean; message?: string }> {
    try {
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        const data = await response.json();
        if (data.success) {
            isAdmin.set(true);
        }
        return data;
    } catch {
        return { success: false, message: 'Nettverksfeil' };
    }
}

export async function adminLogout(): Promise<void> {
    await fetch('/api/auth/logout', { method: 'POST' });
    isAdmin.set(false);
}

export async function adminAddPrinter(printer: string, ip: string, number?: number): Promise<{ success: boolean; message?: string }> {
    const response = await fetch('/api/admin/printers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printer, ip, number })
    });
    const data = await response.json();
    if (data.success) await fetchPrinters();
    return data;
}

export async function adminUpdatePrinter(name: string, updates: { printer?: string; ip?: string; number?: number }): Promise<{ success: boolean; message?: string }> {
    const response = await fetch(`/api/admin/printers/${encodeURIComponent(name)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
    });
    const data = await response.json();
    if (data.success) await fetchPrinters();
    return data;
}

export async function adminDeletePrinter(name: string): Promise<{ success: boolean; message?: string }> {
    const response = await fetch(`/api/admin/printers/${encodeURIComponent(name)}`, {
        method: 'DELETE'
    });
    const data = await response.json();
    if (data.success) await fetchPrinters();
    return data;
}

let printerProfilesGenerated = false;

function generatePrinterProfiles() {

    printerProfiles.set([
        {
            filename: "profile1.ini",
            description: "15% infill, normal hastighet",
            longDescription: "Profil 1: For enkle figurer som ikke trenger verken 'brim' eller 'support'."
        },
        {
            filename: "profile2.ini",
            description: "15% infill, med Brim, normal hastighet",
            longDescription: "Profil 2: For figurer som trenger 'brim' for å feste figuren bedre til plata."
        },
        {
            filename: "profile3.ini",
            description: "15% infill, med supports, normal hastighet",
            longDescription: "Profil 3: For figurer som trenger 'support' for å støtte opp figuren under utskrift."
        },
        {
            filename: "profile4.ini",
            description: "15% infill, med supports og brim, normal hastighet",
            longDescription: "Profil 4: For figurer som trenger både 'brim' og 'support'"
        },
        {
            filename: "profile5.ini",
            description: "5% infill, rask",
            longDescription: "Profil 5: For Store figurer som ikke trenger så mye infill. Raskere utskrift.'"
        },
        {
            filename: "profile6.ini",
            description: "3% infill, rask",
            longDescription: "Profil 5: For Store figurer som ikke trenger så mye infill. Raskere utskrift.'"
        },
        {
            filename: "profile7.ini",
            description: "0% infill, hul",
            longDescription: "Profil 7: For figurer uten infill - helt hule innvendig. Brukes for å spare materiale på store figurer."
        }
    ]);
}

export async function fetchPrinters() {
    try {
        const rawResponse = await fetch('/api/printers');
        if (!rawResponse.ok) return;
        const printerData = await rawResponse.json();
        if (Array.isArray(printerData)) {
            printers.set(printerData);
        }
    } catch {
        // behold siste kjente status ved midlertidig nettverksfeil
    }
}

export async function updatePrinters() {
    // The server returns the printers sorted by number, so the list can be
    // replaced as it is. The keyed each-block in Printers.svelte keeps each
    // card alive across refreshes, and printers added or removed meanwhile
    // show up without a reload.
    await fetchPrinters();
}

export function getFetchedPrinter(printername: string) {
    const printerData = get(printers);
    return printerData.find((printer) => printer.printer === printername);
}

export async function fetchUploadedFiles() {
    const rawResponse = await fetch('/api/uploadedFiles');
    const fileData = await rawResponse.json();
    uploadedFiles.set(fileData.uploadedFiles);
}

export function fetchPrinterProfiles() {
    if (!printerProfilesGenerated) {
        generatePrinterProfiles();
        printerProfilesGenerated = true;
    }
}

export async function startUploadedStlPrint(filename: string, printer: Printer, profile: string, scale: number = 1.0) {
    const data = {
        filename: filename,
        profile: profile,
        printer: printer,
        scale: scale
    }

    fetch('/api/stl/print', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: {
            'Content-Type': 'application/json'
        }
    });
}
