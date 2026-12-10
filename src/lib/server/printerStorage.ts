import fs from 'fs';
import path from 'path';

export interface PhysicalPrinter {
    number: number;
    printer: string;
    ip: string;
}

const DATA_DIR = fs.existsSync('/app/data') ? '/app/data' : path.resolve(process.cwd(), 'data');
const PRINTERS_FILE = path.join(DATA_DIR, 'printers.json');

function ensureDataDir(): void {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
}

function toPrinterNumber(value: unknown): number | null {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
}

function nextFreeNumber(printers: PhysicalPrinter[]): number {
    return printers.reduce((highest, printer) => Math.max(highest, printer.number), 0) + 1;
}

/**
 * Makes sure every entry has a unique number and a name, also for files written
 * before printers were numbered. Entries without a usable number get the first
 * free one, in file order. The list is returned sorted by number.
 */
function normalizePrinters(stored: unknown[]): PhysicalPrinter[] {
    const takenNumbers = new Set<number>();
    const numbers = stored.map((entry) => {
        const number = toPrinterNumber((entry as PhysicalPrinter)?.number);
        if (number === null || takenNumbers.has(number)) {
            return null;
        }
        takenNumbers.add(number);
        return number;
    });

    let candidate = 1;
    const printers = stored.map((entry, index) => {
        let number = numbers[index];
        if (number === null) {
            while (takenNumbers.has(candidate)) {
                candidate++;
            }
            number = candidate;
            takenNumbers.add(number);
        }

        const raw = entry as { printer?: unknown; name?: unknown; ip?: unknown };
        const name = typeof raw?.printer === 'string' && raw.printer
            ? raw.printer
            : typeof raw?.name === 'string' && raw.name
                ? raw.name
                : `printer${number}`;

        return { number, printer: name, ip: typeof raw?.ip === 'string' ? raw.ip : '' };
    });

    return printers.sort((a, b) => a.number - b.number);
}

export function getPrinters(): PhysicalPrinter[] {
    ensureDataDir();
    if (!fs.existsSync(PRINTERS_FILE)) {
        fs.writeFileSync(PRINTERS_FILE, '[]');
        return [];
    }
    const data = fs.readFileSync(PRINTERS_FILE, 'utf-8');
    const stored = JSON.parse(data);
    const printers = normalizePrinters(Array.isArray(stored) ? stored : []);

    // Write back once if the file was missing numbers or was out of order.
    if (JSON.stringify(stored) !== JSON.stringify(printers)) {
        savePrinters(printers);
    }

    return printers;
}

export function savePrinters(printers: PhysicalPrinter[]): void {
    ensureDataDir();
    fs.writeFileSync(PRINTERS_FILE, JSON.stringify(printers, null, 2));
}

export function addPrinter(printer: { printer: string; ip: string; number?: unknown }): PhysicalPrinter[] {
    const printers = getPrinters();
    if (printers.some(p => p.printer === printer.printer)) {
        throw new Error(`Printer "${printer.printer}" already exists`);
    }
    let number = nextFreeNumber(printers);
    if (printer.number !== undefined && printer.number !== null && printer.number !== '') {
        const wanted = toPrinterNumber(printer.number);
        if (wanted === null) {
            throw new Error('Printer number must be a positive whole number');
        }
        if (printers.some(p => p.number === wanted)) {
            throw new Error(`Printer number ${wanted} is already in use`);
        }
        number = wanted;
    }
    let ip = printer.ip;
    if (!ip.startsWith('http')) {
        ip = `http://${ip}`;
    }
    printers.push({ number, printer: printer.printer, ip });
    printers.sort((a, b) => a.number - b.number);
    savePrinters(printers);
    return printers;
}

export function updatePrinter(name: string, updates: Partial<PhysicalPrinter>): PhysicalPrinter[] {
    const printers = getPrinters();
    const index = printers.findIndex(p => p.printer === name);
    if (index === -1) {
        throw new Error(`Printer "${name}" not found`);
    }
    if (updates.printer && updates.printer !== name && printers.some(p => p.printer === updates.printer)) {
        throw new Error(`Printer "${updates.printer}" already exists`);
    }
    if (updates.number !== undefined) {
        const number = toPrinterNumber(updates.number);
        if (number === null) {
            throw new Error('Printer number must be a positive whole number');
        }
        if (printers.some((p, i) => i !== index && p.number === number)) {
            throw new Error(`Printer number ${number} is already in use`);
        }
        printers[index].number = number;
    }
    if (updates.printer) printers[index].printer = updates.printer;
    if (updates.ip) {
        let ip = updates.ip;
        if (!ip.startsWith('http')) {
            ip = `http://${ip}`;
        }
        printers[index].ip = ip;
    }
    printers.sort((a, b) => a.number - b.number);
    savePrinters(printers);
    return printers;
}

export function deletePrinter(name: string): PhysicalPrinter[] {
    const printers = getPrinters();
    const index = printers.findIndex(p => p.printer === name);
    if (index === -1) {
        throw new Error(`Printer "${name}" not found`);
    }
    printers.splice(index, 1);
    savePrinters(printers);
    return printers;
}
