<script lang="ts">
    import { onMount, onDestroy } from 'svelte';
    import { printers, fetchPrinters } from '$lib/stores/printerStore';
    import type { Printer } from '$lib/types/Printer';

    const POLL_INTERVAL_MS = 10_000;

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let clockTimer: ReturnType<typeof setInterval> | null = null;
    let now = new Date();
    let lastUpdated: Date | null = null;
    let refreshing = false;
    let isFullscreen = false;
    let resumingPrinter: string | null = null;
    let toast: { ok: boolean; text: string } | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;

    function isPrinterPaused(p: Printer): boolean {
        return (
            p.state?.text === 'Paused' ||
            p.state?.text === 'Pausing' ||
            Boolean(p.state?.flags?.paused)
        );
    }

    function pauseReason(p: Printer): string {
        const msg = p.printStatus?.message?.trim() ?? '';
        if (msg && msg !== 'Printing' && msg !== 'Pauset' && msg !== 'Paused') {
            return msg;
        }
        return 'Venter på bruker (pauset)';
    }

    function minutesLeft(p: Printer): number | null {
        const st = p.printStatus;
        if (!st || !st.progress || st.progress <= 0) return null;
        return Math.max(1, Math.ceil((st.printDuration / st.progress - st.printDuration) / 60));
    }

    function formatMin(m: number): string {
        if (m < 60) return `${m} min`;
        const h = Math.floor(m / 60);
        const r = m % 60;
        return r === 0 ? `${h} t` : `${h} t ${r} min`;
    }

    function formatClock(d: Date): string {
        return d.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
    }

    function formatEta(minutes: number): string {
        const eta = new Date(now.getTime() + minutes * 60_000);
        return formatClock(eta);
    }

    function cleanFilename(name: string | undefined): string {
        if (!name) return '';
        return name.replace(/\.gcode$/i, '').replace(/_/g, ' ');
    }

    $: free = $printers.filter((p) => p.state?.text === 'Operational' && !isPrinterPaused(p));
    $: waiting = $printers.filter((p) => isPrinterPaused(p));
    $: printing = $printers.filter((p) => p.state?.text === 'Printing' && !isPrinterPaused(p));
    $: offline = $printers.filter(
        (p) => p.state?.text !== 'Operational' && p.state?.text !== 'Printing' && !isPrinterPaused(p),
    );
    $: nextDone = printing
        .map((printer) => ({ printer, minutes: minutesLeft(printer) }))
        .filter((c): c is { printer: Printer; minutes: number } => c.minutes !== null)
        .sort((a, b) => a.minutes - b.minutes)[0];

    async function refreshNow() {
        if (refreshing) return;
        refreshing = true;
        try {
            await fetchPrinters();
            lastUpdated = new Date();
        } finally {
            refreshing = false;
        }
    }

    async function resumePrinter(p: Printer) {
        if (resumingPrinter) return;
        resumingPrinter = p.printer;
        if (toastTimer) clearTimeout(toastTimer);
        try {
            const res = await fetch('/api/printer-command', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ printer: p.printer, action: 'resume' }),
            });
            const data = await res.json().catch(() => ({}));
            toast = {
                ok: Boolean(res.ok && data?.success),
                text: data?.message || (res.ok ? `Fortsetter ${p.printer}.` : 'Kunne ikke fortsette utskriften.'),
            };
            if (res.ok && data?.success) {
                setTimeout(() => refreshNow(), 1000);
            }
        } catch (err) {
            toast = {
                ok: false,
                text: err instanceof Error ? err.message : 'Nettverksfeil mot skriveren.',
            };
        } finally {
            resumingPrinter = null;
            toastTimer = setTimeout(() => (toast = null), 4500);
        }
    }

    function toggleFullscreen() {
        if (typeof document === 'undefined') return;
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
            document.exitFullscreen?.().catch(() => {});
        }
    }

    function handleFullscreenChange() {
        isFullscreen = Boolean(document.fullscreenElement);
    }

    onMount(() => {
        refreshNow();
        pollTimer = setInterval(refreshNow, POLL_INTERVAL_MS);
        clockTimer = setInterval(() => {
            now = new Date();
        }, 15_000);
        document.addEventListener('fullscreenchange', handleFullscreenChange);
        isFullscreen = Boolean(document.fullscreenElement);
    });

    onDestroy(() => {
        if (pollTimer) clearInterval(pollTimer);
        if (clockTimer) clearInterval(clockTimer);
        if (toastTimer) clearTimeout(toastTimer);
        if (typeof document !== 'undefined') {
            document.removeEventListener('fullscreenchange', handleFullscreenChange);
        }
    });
</script>

<svelte:head>
    <title>3D-skrivere Dashboard · Skaperiet</title>
</svelte:head>

<div class="dashboard">
    <header class="dash-header">
        <div class="brand">
            <img src="/images/skaperiet_logo_white.png" alt="Skaperiet" />
            <div class="brand-text">
                <h1>3D-skrivere</h1>
                <span class="subtitle">Skaperverksted · Live status</span>
            </div>
        </div>

        <div class="summary-bar" aria-label="Oppsummering">
            <div class="kpi" class:kpi-good={free.length > 0}>
                <span class="kpi-num">{free.length}<small>/{$printers.length}</small></span>
                <span class="kpi-label">Ledige</span>
            </div>
            {#if waiting.length > 0}
                <div class="kpi kpi-attention">
                    <span class="kpi-num">⚠ {waiting.length}</span>
                    <span class="kpi-label">Venter på deg</span>
                </div>
            {/if}
            <div class="kpi kpi-printing">
                <span class="kpi-num">{printing.length}</span>
                <span class="kpi-label">Skriver ut</span>
            </div>
            {#if free.length === 0 && nextDone}
                <div class="kpi kpi-next">
                    <span class="kpi-num">~{formatMin(nextDone.minutes)}</span>
                    <span class="kpi-label">Neste ledig (#{nextDone.printer.number})</span>
                </div>
            {/if}
            {#if offline.length > 0}
                <div class="kpi kpi-offline">
                    <span class="kpi-num">{offline.length}</span>
                    <span class="kpi-label">Frakoblet</span>
                </div>
            {/if}
        </div>

        <div class="header-right">
            <div class="clock-block">
                <span class="clock">{formatClock(now)}</span>
                <span class="updated">
                    {#if refreshing}
                        Oppdaterer …
                    {:else if lastUpdated}
                        Oppdatert {formatClock(lastUpdated)}
                    {/if}
                </span>
            </div>
            <div class="header-actions">
                <button
                    type="button"
                    class="icon-btn"
                    on:click={refreshNow}
                    disabled={refreshing}
                    title="Oppdater status nå"
                >
                    ↻
                </button>
                <button
                    type="button"
                    class="icon-btn"
                    on:click={toggleFullscreen}
                    title={isFullscreen ? 'Avslutt fullskjerm' : 'Fullskjerm (projektor)'}
                >
                    {isFullscreen ? '⤢' : '⛶'}
                </button>
                <a href="/" class="back-btn" title="Tilbake til Slicer og utskrift">
                    ← Slicer
                </a>
            </div>
        </div>
    </header>

    {#if waiting.length > 0}
        <div class="attention-strip" role="alert">
            {#each waiting as p (p.number ?? p.printer)}
                <div class="attention-item">
                    <span class="attention-text">
                        ⚠ <strong>Skriver #{p.number ?? '?'} ({p.printer})</strong> — {pauseReason(p)}
                        {#if p.printStatus?.filename}
                            <span class="attention-file">({cleanFilename(p.printStatus.filename)})</span>
                        {/if}
                    </span>
                    <button
                        type="button"
                        class="btn-resume-lg"
                        disabled={resumingPrinter !== null}
                        on:click={() => resumePrinter(p)}
                    >
                        {resumingPrinter === p.printer ? 'Sender …' : '▶ Fortsett utskrift'}
                    </button>
                </div>
            {/each}
        </div>
    {/if}

    {#if toast}
        <div class="toast" class:toast-ok={toast.ok} class:toast-err={!toast.ok}>
            {toast.text}
        </div>
    {/if}

    <main class="grid-wrap">
        {#if $printers.length === 0}
            <div class="empty-state">
                <div class="spinner" aria-hidden="true"></div>
                <p>Henter status fra 3D-skriverne …</p>
            </div>
        {:else}
            <div class="printer-grid">
                {#each $printers as p (p.number ?? p.printer)}
                    {@const isPaused = isPrinterPaused(p)}
                    {@const isReady = p.state?.text === 'Operational' && !isPaused}
                    {@const isPrinting = p.state?.text === 'Printing' && !isPaused}
                    {@const isOffline = !isReady && !isPrinting && !isPaused}
                    {@const pct = Math.round((p.printStatus?.progress ?? 0) * 100)}
                    {@const left = isPrinting ? minutesLeft(p) : null}
                    {@const nozzleActual = Math.round(p.temperature?.tool0?.actual ?? 0)}
                    {@const nozzleTarget = Math.round(p.temperature?.tool0?.target ?? 0)}
                    {@const bedActual = Math.round(p.temperature?.bed?.actual ?? 0)}
                    {@const bedTarget = Math.round(p.temperature?.bed?.target ?? 0)}

                    <article
                        class="card"
                        class:card-ready={isReady}
                        class:card-paused={isPaused}
                        class:card-printing={isPrinting}
                        class:card-offline={isOffline}
                    >
                        <div class="card-top">
                            <div class="card-id">
                                <span class="num">#{p.number ?? '?'}</span>
                                <span class="name">{p.printer}</span>
                            </div>
                            <span
                                class="status-pill"
                                class:pill-ready={isReady}
                                class:pill-paused={isPaused}
                                class:pill-printing={isPrinting}
                                class:pill-offline={isOffline}
                            >
                                {#if isReady}
                                    LEDIG
                                {:else if isPaused}
                                    ⚠ VENTER
                                {:else if isPrinting}
                                    SKRIVER UT
                                {:else}
                                    FRAKOBLET
                                {/if}
                            </span>
                        </div>

                        <div class="card-body">
                            {#if isReady}
                                <div class="ready-hero">
                                    <span class="ready-check" aria-hidden="true">✓</span>
                                    <span>Klar til ny utskrift</span>
                                </div>
                            {:else if isPaused}
                                <div class="paused-hero">
                                    <div class="paused-title">⚠ {pauseReason(p)}</div>
                                    {#if p.printStatus}
                                        <div class="progress-row">
                                            <span class="big-pct">{pct}%</span>
                                            <span class="eta-text">Pauset</span>
                                        </div>
                                        <div class="bar-track">
                                            <div class="bar-fill bar-paused" style="width: {pct}%"></div>
                                        </div>
                                        {#if p.printStatus.filename}
                                            <div class="filename" title={p.printStatus.filename}>
                                                {cleanFilename(p.printStatus.filename)}
                                            </div>
                                        {/if}
                                    {/if}
                                    <button
                                        type="button"
                                        class="btn-resume-card"
                                        disabled={resumingPrinter !== null}
                                        on:click={() => resumePrinter(p)}
                                    >
                                        {resumingPrinter === p.printer ? 'Sender …' : '▶ Fortsett etter bytte'}
                                    </button>
                                </div>
                            {:else if isPrinting}
                                <div class="printing-hero">
                                    <div class="progress-row">
                                        <span class="big-pct">{pct}%</span>
                                        {#if left !== null}
                                            <div class="eta-col">
                                                <span class="eta-main">~{formatMin(left)} igjen</span>
                                                <span class="eta-clock">Ferdig ca. {formatEta(left)}</span>
                                            </div>
                                        {/if}
                                    </div>
                                    <div class="bar-track">
                                        <div class="bar-fill bar-printing" style="width: {pct}%"></div>
                                    </div>
                                    {#if p.printStatus?.filename}
                                        <div class="filename" title={p.printStatus.filename}>
                                            {cleanFilename(p.printStatus.filename)}
                                        </div>
                                    {/if}
                                </div>
                            {:else}
                                <div class="offline-hero">
                                    <span>Skriveren er avslått eller frakoblet</span>
                                </div>
                            {/if}
                        </div>

                        <div class="card-footer">
                            <span class="temp" class:temp-hot={nozzleTarget > 0 || nozzleActual > 50}>
                                Dyse <strong>{nozzleActual}°</strong>{#if nozzleTarget > 0}/{nozzleTarget}°{/if}C
                            </span>
                            <span class="temp" class:temp-hot={bedTarget > 0 || bedActual > 45}>
                                Plate <strong>{bedActual}°</strong>{#if bedTarget > 0}/{bedTarget}°{/if}C
                            </span>
                        </div>
                    </article>
                {/each}
            </div>
        {/if}
    </main>
</div>

<style>
    :global(html, body) {
        margin: 0;
        padding: 0;
        background: #0b1120;
        color: #f8fafc;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }

    .dashboard {
        min-height: 100dvh;
        display: flex;
        flex-direction: column;
        background: radial-gradient(circle at top left, #132238 0%, #0b1120 55%);
        color: #f8fafc;
        box-sizing: border-box;
    }

    .dash-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 14px 24px;
        background: rgba(15, 23, 42, 0.9);
        border-bottom: 1px solid rgba(148, 163, 184, 0.18);
    }

    .brand {
        display: flex;
        align-items: center;
        gap: 14px;
    }

    .brand img {
        height: 40px;
        display: block;
    }

    .brand-text h1 {
        margin: 0;
        font-size: clamp(20px, 2.2vw, 28px);
        font-weight: 800;
        line-height: 1.1;
        letter-spacing: -0.01em;
    }

    .subtitle {
        font-size: 13px;
        color: #94a3b8;
        font-weight: 500;
    }

    .summary-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
    }

    .kpi {
        display: flex;
        align-items: baseline;
        gap: 8px;
        padding: 8px 14px;
        border-radius: 12px;
        background: rgba(30, 41, 59, 0.85);
        border: 1px solid rgba(148, 163, 184, 0.2);
    }

    .kpi-num {
        font-size: clamp(20px, 2.2vw, 28px);
        font-weight: 800;
        line-height: 1;
    }

    .kpi-num small {
        font-size: 0.65em;
        font-weight: 600;
        opacity: 0.7;
    }

    .kpi-label {
        font-size: 13px;
        font-weight: 600;
        color: #cbd5e1;
        text-transform: uppercase;
        letter-spacing: 0.04em;
    }

    .kpi-good {
        background: rgba(22, 163, 74, 0.2);
        border-color: rgba(74, 222, 128, 0.45);
        color: #86efac;
    }

    .kpi-attention {
        background: rgba(234, 88, 12, 0.28);
        border-color: #fb923c;
        color: #fed7aa;
        animation: dash-pulse 1.8s ease-in-out infinite;
    }

    .kpi-printing {
        background: rgba(14, 165, 233, 0.16);
        border-color: rgba(56, 189, 248, 0.35);
        color: #7dd3fc;
    }

    .kpi-next {
        background: rgba(245, 158, 11, 0.18);
        border-color: rgba(251, 191, 36, 0.4);
        color: #fde68a;
    }

    .kpi-offline {
        background: rgba(100, 116, 139, 0.2);
        border-color: rgba(148, 163, 184, 0.25);
        color: #94a3b8;
    }

    .header-right {
        display: flex;
        align-items: center;
        gap: 16px;
    }

    .clock-block {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
    }

    .clock {
        font-size: clamp(22px, 2.2vw, 30px);
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        line-height: 1;
    }

    .updated {
        font-size: 11.5px;
        color: #94a3b8;
        margin-top: 2px;
    }

    .header-actions {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .icon-btn,
    .back-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 36px;
        padding: 0 12px;
        border-radius: 9px;
        border: 1px solid rgba(148, 163, 184, 0.28);
        background: rgba(30, 41, 59, 0.8);
        color: #e2e8f0;
        font-size: 14px;
        font-weight: 700;
        font-family: inherit;
        text-decoration: none;
        cursor: pointer;
    }

    .icon-btn {
        width: 36px;
        padding: 0;
        font-size: 18px;
    }

    .icon-btn:hover:not(:disabled),
    .back-btn:hover {
        background: rgba(51, 65, 85, 0.95);
        color: #ffffff;
    }

    .icon-btn:disabled {
        opacity: 0.5;
        cursor: wait;
    }

    .attention-strip {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px 24px;
        background: linear-gradient(90deg, #9a3412, #c2410c);
        border-bottom: 2px solid #fb923c;
    }

    .attention-item {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-size: clamp(16px, 1.6vw, 22px);
        color: #ffffff;
    }

    .attention-file {
        opacity: 0.85;
        font-size: 0.85em;
    }

    .btn-resume-lg {
        padding: 8px 16px;
        border-radius: 10px;
        border: none;
        background: #ffffff;
        color: #9a3412;
        font-size: 15px;
        font-weight: 800;
        font-family: inherit;
        cursor: pointer;
    }

    .btn-resume-lg:hover:not(:disabled) {
        background: #ffedd5;
    }

    .toast {
        margin: 12px 24px 0 24px;
        padding: 10px 16px;
        border-radius: 10px;
        font-size: 14px;
        font-weight: 700;
    }

    .toast-ok {
        background: rgba(22, 163, 74, 0.25);
        border: 1px solid #4ade80;
        color: #bbf7d0;
    }

    .toast-err {
        background: rgba(220, 38, 38, 0.25);
        border: 1px solid #f87171;
        color: #fecaca;
    }

    .grid-wrap {
        flex: 1;
        padding: 20px 24px 24px 24px;
        display: flex;
        flex-direction: column;
    }

    .empty-state {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        color: #94a3b8;
        font-size: 20px;
    }

    .spinner {
        width: 40px;
        height: 40px;
        border: 4px solid rgba(148, 163, 184, 0.25);
        border-top-color: #38bdf8;
        border-radius: 50%;
        animation: spin 0.9s linear infinite;
    }

    .printer-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
        gap: 18px;
        flex: 1;
        align-content: start;
    }

    .card {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 14px;
        padding: 18px 20px;
        border-radius: 16px;
        background: rgba(30, 41, 59, 0.82);
        border: 2px solid rgba(148, 163, 184, 0.2);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
        min-height: 200px;
    }

    .card-ready {
        border-color: rgba(74, 222, 128, 0.55);
        background: linear-gradient(160deg, rgba(22, 101, 52, 0.35), rgba(15, 23, 42, 0.9));
    }

    .card-printing {
        border-color: rgba(56, 189, 248, 0.5);
        background: linear-gradient(160deg, rgba(12, 74, 110, 0.38), rgba(15, 23, 42, 0.92));
    }

    .card-paused {
        border-color: #f97316;
        background: linear-gradient(160deg, rgba(154, 52, 18, 0.45), rgba(15, 23, 42, 0.95));
        box-shadow: 0 0 0 3px rgba(249, 115, 22, 0.3), 0 10px 28px rgba(0, 0, 0, 0.35);
    }

    .card-offline {
        opacity: 0.52;
        background: rgba(15, 23, 42, 0.7);
        border-color: rgba(100, 116, 139, 0.25);
    }

    .card-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
    }

    .card-id {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
    }

    .num {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 44px;
        height: 40px;
        padding: 0 10px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.12);
        font-size: clamp(20px, 2vw, 26px);
        font-weight: 900;
        color: #ffffff;
    }

    .card-ready .num { background: #16a34a; }
    .card-paused .num { background: #ea580c; }
    .card-printing .num { background: #0284c7; }

    .name {
        font-size: clamp(18px, 1.8vw, 24px);
        font-weight: 700;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .status-pill {
        padding: 5px 12px;
        border-radius: 999px;
        font-size: 13px;
        font-weight: 800;
        letter-spacing: 0.05em;
        white-space: nowrap;
    }

    .pill-ready {
        background: #16a34a;
        color: #ffffff;
    }

    .pill-paused {
        background: #ea580c;
        color: #ffffff;
        animation: dash-pulse 1.5s ease-in-out infinite;
    }

    .pill-printing {
        background: #0284c7;
        color: #ffffff;
    }

    .pill-offline {
        background: #334155;
        color: #94a3b8;
    }

    .card-body {
        flex: 1;
        display: flex;
        flex-direction: column;
        justify-content: center;
    }

    .ready-hero {
        display: flex;
        align-items: center;
        gap: 12px;
        font-size: clamp(20px, 2vw, 26px);
        font-weight: 700;
        color: #86efac;
        padding: 12px 0;
    }

    .ready-check {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        background: rgba(22, 163, 74, 0.3);
        border: 2px solid #4ade80;
        font-size: 22px;
    }

    .printing-hero,
    .paused-hero {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .paused-title {
        font-size: clamp(16px, 1.5vw, 20px);
        font-weight: 800;
        color: #fed7aa;
    }

    .progress-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
    }

    .big-pct {
        font-size: clamp(32px, 3.4vw, 46px);
        font-weight: 900;
        line-height: 1;
        font-variant-numeric: tabular-nums;
        color: #ffffff;
    }

    .eta-col {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
    }

    .eta-main {
        font-size: clamp(18px, 1.7vw, 22px);
        font-weight: 800;
        color: #7dd3fc;
    }

    .eta-clock,
    .eta-text {
        font-size: 13.5px;
        color: #cbd5e1;
        font-weight: 600;
    }

    .bar-track {
        width: 100%;
        height: 14px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.75);
        overflow: hidden;
        border: 1px solid rgba(148, 163, 184, 0.2);
    }

    .bar-fill {
        height: 100%;
        border-radius: 999px;
        transition: width 0.5s ease;
    }

    .bar-printing {
        background: linear-gradient(90deg, #0284c7, #38bdf8);
    }

    .bar-paused {
        background: linear-gradient(90deg, #ea580c, #fb923c);
    }

    .filename {
        font-size: 15px;
        font-weight: 600;
        color: #e2e8f0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .btn-resume-card {
        align-self: flex-start;
        padding: 7px 14px;
        border-radius: 8px;
        border: none;
        background: #ea580c;
        color: #ffffff;
        font-size: 14px;
        font-weight: 800;
        font-family: inherit;
        cursor: pointer;
    }

    .btn-resume-card:hover:not(:disabled) {
        background: #c2410c;
    }

    .offline-hero {
        font-size: 16px;
        color: #94a3b8;
        font-weight: 500;
        padding: 12px 0;
    }

    .card-footer {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        padding-top: 10px;
        border-top: 1px solid rgba(148, 163, 184, 0.16);
        font-size: 14px;
        color: #94a3b8;
        font-variant-numeric: tabular-nums;
    }

    .temp-hot {
        color: #fdba74;
    }

    @keyframes dash-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.72; }
    }

    @keyframes spin {
        to { transform: rotate(360deg); }
    }
</style>
