import type { RequestHandler } from '@sveltejs/kit';
import type { Printer } from '$lib/types/Printer';
import { getPrinters } from '$lib/server/printerStorage';


const PRINTER_FETCH_TIMEOUT_MS = 2000;

export const GET: RequestHandler = async () => {
    const physicalPrinters = getPrinters();
    const printerData = await Promise.all(physicalPrinters.map(async (printer) => {
        const printerIP = printer.ip;
        try {
            const response = await fetch(`${printerIP}/api/printer`, {
                signal: AbortSignal.timeout(PRINTER_FETCH_TIMEOUT_MS),
            });
            const data = await response.json();
            let returnData: Printer = {
                number: printer.number,
                printer: printer.printer,
                ip: printerIP.replace('http://', ''),
                temperature: data.temperature,
                state: data.state
            };


            const isPaused =
                data.state?.text === 'Paused' ||
                data.state?.text === 'Pausing' ||
                Boolean(data.state?.flags?.paused);
            const isPrinting = data.state?.text === 'Printing' || Boolean(data.state?.flags?.printing);

            if (isPrinting || isPaused) {
                try {
                    const printingStatus = await fetch(`${printerIP}/printer/objects/query?print_stats&display_status`, {
                        signal: AbortSignal.timeout(PRINTER_FETCH_TIMEOUT_MS),
                    });
                    const printingData = await printingStatus.json();
                    const statusObj = printingData?.result?.status;
                    const disp = statusObj?.display_status;
                    const stats = statusObj?.print_stats;

                    if (stats || disp) {
                        // @ts-ignore
                        returnData.printStatus = {
                            progress: disp?.progress ?? 0,
                            message: disp?.message || (isPaused ? 'Pauset' : 'Printing'),
                            printDuration: stats?.print_duration ?? 0,
                            totalDuration: stats?.total_duration ?? 0,
                            filamentUsed: stats?.filament_used ?? 0,
                            filename: stats?.filename ?? '',
                        };
                    }
                } catch {
                    // Behold grunnstatus fra /api/printer hvis objektoppslag feiler
                }
            }
            return returnData;
        } catch (error) {
            return {
                number: printer.number,
                printer: printer.printer,
                ip: printerIP.replace('http://', ''),
                temperature: {
                    bed: { actual: 0, target: 0 },
                    tool0: { actual: 0, target: 0 }
                },
                state: {
                    text: 'Offline',
                    flags: {
                        operational: false,
                        paused: false,
                        printing: false,
                        cancelling: false,
                        pausing: false,
                        error: true,
                        ready: false,
                        closedOrError: true
                    }
                },
                error: 'Could not fetch data'
            };
        }
    }));

    return new Response(JSON.stringify(printerData), {
        status: 200,
        headers: {
            'Content-Type': 'application/json'
        }
    });
};
