<script lang="ts">
    import {printers} from '$lib/stores/printerStore';
    import type {Printer} from '$lib/types/Printer';

    // Minutes left of the running print, from the same numbers the card shows.
    function minutesLeft(printer: Printer): number | null {
        const status = printer.printStatus;
        if (!status || !status.progress) {
            return null;
        }
        return Math.ceil(((status.printDuration / status.progress) - status.printDuration) / 60);
    }

    function formatMinutes(minutes: number): string {
        if (minutes < 60) {
            return `${minutes} min`;
        }
        const hours = Math.floor(minutes / 60);
        const rest = minutes % 60;
        return rest === 0 ? `${hours} t` : `${hours} t ${rest} min`;
    }

    // Keeps the tile on one or two lines also when all the printers are listed.
    function names(list: Printer[]): string {
        const shown = list.slice(0, 3).map((printer) => `${printer.number} (${printer.printer})`).join(', ');
        return list.length > 3 ? `${shown} + ${list.length - 3} til` : shown;
    }

    function isPrinterPaused(printer: Printer): boolean {
        return (
            printer.state?.text === 'Paused' ||
            printer.state?.text === 'Pausing' ||
            Boolean(printer.state?.flags?.paused)
        );
    }

    $: free = $printers.filter((printer) => printer.state?.text === 'Operational' && !isPrinterPaused(printer));
    $: waiting = $printers.filter((printer) => isPrinterPaused(printer));
    $: printing = $printers.filter((printer) => printer.state?.text === 'Printing' && !isPrinterPaused(printer));
    $: unavailable = $printers.filter((printer) => printer.state?.text !== 'Operational' && printer.state?.text !== 'Printing' && !isPrinterPaused(printer));
    $: nextDone = printing
        .map((printer) => ({printer, minutes: minutesLeft(printer)}))
        .filter((candidate): candidate is {printer: Printer; minutes: number} => candidate.minutes !== null)
        .sort((a, b) => a.minutes - b.minutes)[0];
</script>

<div class="summary">
    {#if $printers.length === 0}
        <div class="tile">
            <div class="tile-label">Printerstatus</div>
            <div class="tile-value tile-value-muted">…</div>
            <div class="tile-note">Henter status fra printerne</div>
        </div>
    {:else}
        <div class="tile">
            <div class="tile-label">Ledige nå</div>
            <div class="tile-value {free.length > 0 ? 'tile-value-good' : 'tile-value-muted'}">
                {free.length}<span class="tile-value-total">/{$printers.length}</span>
            </div>
            <div class="tile-note">{free.length > 0 ? `Printer ${names(free)}` : 'Alle printerne er opptatt'}</div>
        </div>

        <div class="tile">
            <div class="tile-label">Første ledige printer</div>
            {#if free.length > 0}
                <div class="tile-value tile-value-good">Nå</div>
                <div class="tile-note">Printer {free[0].number} ({free[0].printer}) er klar til bruk</div>
            {:else if nextDone}
                <div class="tile-value">om {formatMinutes(nextDone.minutes)}</div>
                <div class="tile-note">Printer {nextDone.printer.number} ({nextDone.printer.printer}) blir ferdig først</div>
            {:else}
                <div class="tile-value tile-value-muted">ukjent</div>
                <div class="tile-note">Ingen av printerne melder fremdrift</div>
            {/if}
        </div>

        {#if waiting.length > 0}
            <div class="tile tile-attention">
                <div class="tile-label">Venter på handling</div>
                <div class="tile-value tile-value-warn">{waiting.length}</div>
                <div class="tile-note">Printer {names(waiting)} (f.eks. fargeskift / pause)</div>
            </div>
        {/if}

        <div class="tile">
            <div class="tile-label">Skriver ut</div>
            <div class="tile-value {printing.length > 0 ? '' : 'tile-value-muted'}">{printing.length}</div>
            <div class="tile-note">{printing.length > 0 ? `Printer ${names(printing)}` : 'Ingen utskrifter på gang'}</div>
        </div>

        <div class="tile">
            <div class="tile-label">Ikke tilgjengelig</div>
            <div class="tile-value {unavailable.length > 0 ? 'tile-value-bad' : 'tile-value-muted'}">{unavailable.length}</div>
            <div class="tile-note">{unavailable.length > 0 ? `Printer ${names(unavailable)}` : 'Alle printerne svarer'}</div>
        </div>
    {/if}
</div>

<style>
    .summary {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
        gap: 10px;
        margin: 0 0 25px 0;
    }

    .tile {
        border: 1px solid #ddd;
        border-left: 4px solid #2c772d;
        border-radius: 6px;
        padding: 12px 15px;
        background: #fafafa;
    }

    .tile-label {
        font-size: 13px;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #666;
    }

    .tile-value {
        font-size: 32px;
        font-weight: 600;
        line-height: 1.2;
        color: #222;
    }

    .tile-value-good {
        color: #2c772d;
    }

    .tile-value-bad {
        color: #b05555;
    }

    .tile-attention {
        border-left-color: #d97706;
        background: #fffbeb;
    }

    .tile-value-warn {
        color: #b45309;
    }

    .tile-value-muted {
        color: #999;
    }

    .tile-value-total {
        font-size: 20px;
        font-weight: 400;
        color: #666;
    }

    .tile-note {
        font-size: 14px;
        color: #555;
    }
</style>
