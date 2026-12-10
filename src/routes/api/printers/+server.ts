import type { RequestHandler } from '@sveltejs/kit';
import type { Printer } from '$lib/types/Printer';
import { getPrinters } from '$lib/server/printerStorage';


export const GET: RequestHandler = async () => {
    const physicalPrinters = getPrinters();
    const printerData = await Promise.all(physicalPrinters.map(async (printer) => {
        console.log('-----');
        console.log(printer);
        console.log(printer.ip);
        const printerIP = printer.ip;
        try {
            const response = await fetch(`${printerIP}/api/printer`);
            const data = await response.json();
            let returnData: Printer = {
                number: printer.number,
                printer: printer.printer,
                ip: printerIP.replace('http://', ''),
                temperature: data.temperature,
                state: data.state
            };


            if (data.state.text === "Printing") {
                const printingStatus = await fetch(`${printerIP}/printer/objects/query?print_stats&display_status`);
                const printingData = await printingStatus.json();

                if (printingData?.result?.status?.display_status?.message === 'Printing') {
                    // @ts-ignore
                    returnData.printStatus = {
                        progress: printingData.result.status.display_status.progress,
                        message: printingData.result.status.display_status.message,
                        printDuration: printingData.result.status.print_stats.print_duration,
                        totalDuration: printingData.result.status.print_stats.total_duration,
                        filamentUsed: printingData.result.status.print_stats.filament_used,
                        filename: printingData.result.status.print_stats.filename
                    }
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
