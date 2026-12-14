<script lang="ts">
    import { createEventDispatcher } from 'svelte';
    import {
        printers,
        isAdmin,
        updatePrinters,
        adminAddPrinter,
        adminUpdatePrinter,
        adminDeletePrinter,
    } from '$lib/stores/printerStore';
    import type { Printer } from '$lib/types/Printer';

    export let selectedPrinterName: string = '';

    const dispatch = createEventDispatcher<{ openTuning: { printer: string } }>();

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

    $: free = $printers.filter((p) => p.state?.text === 'Operational' && !isPrinterPaused(p));
    $: waiting = $printers.filter((p) => isPrinterPaused(p));
    $: printing = $printers.filter((p) => p.state?.text === 'Printing' && !isPrinterPaused(p));
    $: unavailable = $printers.filter(
        (p) => p.state?.text !== 'Operational' && p.state?.text !== 'Printing' && !isPrinterPaused(p),
    );
    $: nextDone = printing
        .map((printer) => ({ printer, minutes: minutesLeft(printer) }))
        .filter((c): c is { printer: Printer; minutes: number } => c.minutes !== null)
        .sort((a, b) => a.minutes - b.minutes)[0];

    // Velg første ledige skriver automatisk hvis ingen gyldig skriver er valgt ennå.
    $: {
        const current = $printers.find((p) => p.printer === selectedPrinterName);
        if (!current || current.state?.text !== 'Operational') {
            const firstFree = $printers.find((p) => p.state?.text === 'Operational');
            if (firstFree) {
                selectedPrinterName = firstFree.printer;
            } else if (!current) {
                selectedPrinterName = '';
            }
        }
    }

    let editingPrinter: string | null = null;
    let editNumber: number | '' = '';
    let editName = '';
    let editIp = '';
    let editError = '';

    let showAddForm = false;
    let newNumber: number | '' = '';
    let newName = '';
    let newIp = '';
    let addError = '';

    // ── Høyreklikk-meny for forvarming / slå av varme ────────────────────────
    let ctxMenu: { printer: Printer; x: number; y: number } | null = null;
    let cmdBusy = false;
    let cmdFeedback: { ok: boolean; text: string } | null = null;
    let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

    function openContextMenu(e: MouseEvent, p: Printer) {
        const menuW = 225;
        const menuH = 128;
        const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
        const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
        ctxMenu = { printer: p, x: Math.max(8, x), y: Math.max(8, y) };
    }

    function closeContextMenu() {
        ctxMenu = null;
    }

    async function runPrinterCommand(p: Printer, action: 'preheat-pla' | 'cooldown' | 'resume') {
        closeContextMenu();
        if (cmdBusy) return;
        cmdBusy = true;
        cmdFeedback = null;
        if (feedbackTimer) clearTimeout(feedbackTimer);

        try {
            const res = await fetch('/api/printer-command', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ printer: p.printer, action }),
            });
            const data = await res.json().catch(() => ({}));
            cmdFeedback = {
                ok: Boolean(res.ok && data?.success),
                text: data?.message || (res.ok ? 'Kommando sendt.' : 'Kunne ikke sende kommando.'),
            };
            if (res.ok && data?.success) {
                setTimeout(() => updatePrinters(), 800);
            }
        } catch (err) {
            cmdFeedback = {
                ok: false,
                text: err instanceof Error ? err.message : 'Nettverksfeil mot skriveren.',
            };
        } finally {
            cmdBusy = false;
            feedbackTimer = setTimeout(() => (cmdFeedback = null), 4500);
        }
    }

    function minutesLeft(p: Printer): number | null {
        const st = p.printStatus;
        if (!st || !st.progress) return null;
        return Math.ceil((st.printDuration / st.progress - st.printDuration) / 60);
    }

    function formatMin(m: number): string {
        if (m < 60) return `${m} min`;
        const h = Math.floor(m / 60);
        const r = m % 60;
        return r === 0 ? `${h} t` : `${h} t ${r} min`;
    }

    function startEdit(p: Printer) {
        editingPrinter = p.printer;
        editNumber = p.number;
        editName = p.printer;
        editIp = p.ip;
        editError = '';
    }

    async function saveEdit() {
        if (!editingPrinter) return;
        editError = '';
        const number =
            Number.isFinite(Number(editNumber)) && editNumber !== ''
                ? Number(editNumber)
                : undefined;
        const res = await adminUpdatePrinter(editingPrinter, {
            printer: editName,
            ip: editIp,
            number,
        });
        if (res.success) {
            editingPrinter = null;
        } else {
            editError = res.message || 'Kunne ikke lagre';
        }
    }

    async function removePrinter(name: string) {
        if (!confirm(`Er du sikker på at du vil slette ${name}?`)) return;
        await adminDeletePrinter(name);
    }

    async function handleAdd() {
        addError = '';
        if (!newName.trim() || !newIp.trim()) {
            addError = 'Navn og IP er påkrevd';
            return;
        }
        const number =
            Number.isFinite(Number(newNumber)) && newNumber !== '' ? Number(newNumber) : undefined;
        const res = await adminAddPrinter(newName.trim(), newIp.trim(), number);
        if (res.success) {
            newNumber = '';
            newName = '';
            newIp = '';
            showAddForm = false;
        } else {
            addError = res.message || 'Kunne ikke legge til skriver';
        }
    }
</script>

<svelte:window
    on:click={closeContextMenu}
    on:keydown={(e) => {
        if (e.key === 'Escape') closeContextMenu();
    }}
/>

<section class="printer-bar-section" aria-label="Status på 3D-skrivere">
    <div class="bar-header">
        <div class="bar-title-group">
            <h2>3D-skrivere</h2>
            {#if $printers.length === 0}
                <span class="stat-pill muted">Henter status …</span>
            {:else}
                <div class="summary-pills" aria-label="Oppsummering av skriverstatus">
                    <span class="stat-pill" class:good={free.length > 0} class:muted={free.length === 0}>
                        <strong>{free.length}/{ $printers.length }</strong> ledige
                    </span>
                    {#if free.length === 0 && nextDone}
                        <span class="stat-pill warn">
                            Neste ledig om <strong>{formatMin(nextDone.minutes)}</strong> (#{nextDone.printer.number})
                        </span>
                    {/if}
                    {#if waiting.length > 0}
                        <span class="stat-pill attention">
                            ⚠ <strong>{waiting.length}</strong> venter på handling
                        </span>
                    {/if}
                    {#if printing.length > 0}
                        <span class="stat-pill warn">
                            <strong>{printing.length}</strong> skriver ut
                        </span>
                    {/if}
                    {#if unavailable.length > 0}
                        <span class="stat-pill bad">
                            <strong>{unavailable.length}</strong> frakoblet
                        </span>
                    {/if}
                </div>
            {/if}
            {#if cmdFeedback}
                <span class="cmd-toast" class:ok={cmdFeedback.ok} class:err-toast={!cmdFeedback.ok}>
                    {cmdFeedback.text}
                </span>
            {/if}
        </div>
        {#if $isAdmin}
            <div class="admin-header-btns">
                <button
                    type="button"
                    class="tuning-btn"
                    on:click={() => dispatch('openTuning', { printer: '' })}
                    title="Finjuster slicer-profil for alle eller enkelte skrivere"
                >
                    ⚙ Slicer-tuning
                </button>
                <button
                    type="button"
                    class="add-btn"
                    on:click={() => {
                        showAddForm = !showAddForm;
                        addError = '';
                    }}
                >
                    {showAddForm ? 'Lukk' : '+ Legg til skriver'}
                </button>
            </div>
        {/if}
    </div>

    {#if $isAdmin && showAddForm}
        <div class="admin-panel">
            <input type="number" min="1" bind:value={newNumber} placeholder="Nr" class="input-sm" />
            <input type="text" bind:value={newName} placeholder="Navn (f.eks. neptune6)" />
            <input type="text" bind:value={newIp} placeholder="IP (f.eks. 192.168.68.57:7125)" />
            <button type="button" class="btn-save" on:click={handleAdd}>Lagre</button>
            {#if addError}<span class="err">{addError}</span>{/if}
        </div>
    {/if}

    <div class="printer-cards">
        {#each $printers as p (p.number ?? p.printer)}
            {@const isPaused = isPrinterPaused(p)}
            {@const isReady = p.state?.text === 'Operational' && !isPaused}
            {@const isPrinting = p.state?.text === 'Printing' && !isPaused}
            {@const isSelected = selectedPrinterName === p.printer && isReady}
            {@const left = isPrinting ? minutesLeft(p) : null}
            {@const nozzleActual = Math.round(p.temperature?.tool0?.actual ?? 0)}
            {@const nozzleTarget = Math.round(p.temperature?.tool0?.target ?? 0)}
            {@const bedActual = Math.round(p.temperature?.bed?.actual ?? 0)}
            {@const bedTarget = Math.round(p.temperature?.bed?.target ?? 0)}

            {#if editingPrinter === p.printer && $isAdmin}
                <div class="pcard editing">
                    <div class="edit-fields">
                        <input type="number" min="1" bind:value={editNumber} placeholder="Nr" />
                        <input type="text" bind:value={editName} placeholder="Navn" />
                        <input type="text" bind:value={editIp} placeholder="IP" />
                    </div>
                    {#if editError}<div class="err">{editError}</div>{/if}
                    <div class="edit-actions">
                        <button type="button" class="btn-save" on:click={saveEdit}>Lagre</button>
                        <button type="button" class="btn-cancel" on:click={() => (editingPrinter = null)}>
                            Avbryt
                        </button>
                    </div>
                </div>
            {:else}
                <div
                    class="pcard"
                    class:ready={isReady}
                    class:paused={isPaused}
                    class:printing={isPrinting}
                    class:offline={!isReady && !isPrinting && !isPaused}
                    class:selected={isSelected}
                    role="button"
                    tabindex={isReady ? 0 : -1}
                    aria-pressed={isSelected}
                    title={isReady ? 'Klikk for å velge • Høyreklikk for forvarming / slå av varme' : undefined}
                    on:click={() => {
                        if (isReady) selectedPrinterName = p.printer;
                    }}
                    on:contextmenu|preventDefault={(e) => openContextMenu(e, p)}
                    on:keydown={(e) => {
                        if (isReady && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            selectedPrinterName = p.printer;
                        }
                    }}
                >
                    <div class="pcard-top">
                        <div class="pcard-title">
                            <span class="pnum">#{p.number ?? '?'}</span>
                            <span class="pname">{p.printer}</span>
                        </div>
                        <span class="badge" class:ready={isReady} class:paused={isPaused} class:printing={isPrinting}>
                            {#if isReady}
                                {isSelected ? 'Valgt ✓' : 'Ledig'}
                            {:else if isPaused}
                                ⚠ Venter
                            {:else if isPrinting}
                                {p.printStatus ? `${Math.round(p.printStatus.progress * 100)}%` : 'Skriver ut'}
                            {:else}
                                Frakoblet
                            {/if}
                        </span>
                    </div>

                    <div class="pcard-temps">
                        <span class:heating={nozzleTarget > 0}>
                            Dyse: {nozzleActual}°{#if nozzleTarget > 0}/{nozzleTarget}°{/if}C
                        </span>
                        <span class:heating={bedTarget > 0}>
                            Plate: {bedActual}°{#if bedTarget > 0}/{bedTarget}°{/if}C
                        </span>
                    </div>

                    {#if isPaused}
                        <div class="pause-banner">
                            <span class="pause-reason" title={pauseReason(p)}>⚠ {pauseReason(p)}</span>
                            <button
                                type="button"
                                class="btn-resume"
                                disabled={cmdBusy}
                                on:click|stopPropagation={() => runPrinterCommand(p, 'resume')}
                                title="Send RESUME til skriveren etter filamentbytte"
                            >
                                ▶ Fortsett
                            </button>
                        </div>
                    {/if}

                    {#if (isPrinting || isPaused) && p.printStatus}
                        <div class="progress-wrap">
                            <div
                                class="progress-fill"
                                class:paused-fill={isPaused}
                                style="width: {Math.round((p.printStatus.progress || 0) * 100)}%"
                            ></div>
                        </div>
                        <div class="print-meta" title={p.printStatus.filename}>
                            <span class="pfile">{p.printStatus.filename}</span>
                            {#if isPaused}
                                <span class="pleft">{Math.round((p.printStatus.progress || 0) * 100)}%</span>
                            {:else if left !== null}
                                <span class="pleft">~{formatMin(left)}</span>
                            {/if}
                        </div>
                    {/if}

                    {#if $isAdmin}
                        <div class="admin-row">
                            <button
                                type="button"
                                class="link-btn"
                                on:click|stopPropagation={() => startEdit(p)}
                            >
                                Rediger
                            </button>
                            <button
                                type="button"
                                class="link-btn danger"
                                on:click|stopPropagation={() => removePrinter(p.printer)}
                            >
                                Slett
                            </button>
                        </div>
                    {/if}
                </div>
            {/if}
        {/each}
    </div>

    {#if ctxMenu}
        {@const menuPaused = isPrinterPaused(ctxMenu.printer)}
        {@const menuReady = ctxMenu.printer.state?.text === 'Operational' && !menuPaused}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
            class="ctx-menu"
            role="menu"
            style="left: {ctxMenu.x}px; top: {ctxMenu.y}px;"
            on:click|stopPropagation
        >
            <div class="ctx-header">
                #{ctxMenu.printer.number ?? '?'} {ctxMenu.printer.printer}
            </div>
            {#if menuPaused}
                <button
                    type="button"
                    role="menuitem"
                    class="ctx-item"
                    disabled={cmdBusy}
                    on:click={() => ctxMenu && runPrinterCommand(ctxMenu.printer, 'resume')}
                >
                    <span>▶ Fortsett utskrift</span>
                    <small>RESUME</small>
                </button>
            {/if}
            <button
                type="button"
                role="menuitem"
                class="ctx-item"
                disabled={!menuReady || cmdBusy}
                on:click={() => ctxMenu && runPrinterCommand(ctxMenu.printer, 'preheat-pla')}
            >
                <span>🔥 Forvarm PLA</span>
                <small>215° / 65°C</small>
            </button>
            <button
                type="button"
                role="menuitem"
                class="ctx-item"
                disabled={!menuReady || cmdBusy}
                on:click={() => ctxMenu && runPrinterCommand(ctxMenu.printer, 'cooldown')}
            >
                <span>❄️ Slå av varme</span>
                <small>0°C</small>
            </button>
            {#if $isAdmin}
                <button
                    type="button"
                    role="menuitem"
                    class="ctx-item ctx-sep"
                    on:click={() => {
                        const target = ctxMenu?.printer.printer ?? '';
                        closeContextMenu();
                        dispatch('openTuning', { printer: target });
                    }}
                >
                    <span>⚙ Finjuster profil</span>
                    <small>Admin</small>
                </button>
            {/if}
            {#if !menuReady && !menuPaused}
                <div class="ctx-note">
                    {ctxMenu.printer.state?.text === 'Printing'
                        ? 'Kan ikke endres mens skriveren printer.'
                        : 'Skriveren er frakoblet.'}
                </div>
            {/if}
        </div>
    {/if}
</section>

<style>
    .printer-bar-section {
        margin-bottom: 10px;
    }
    .bar-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
    }
    .bar-title-group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
    }
    .bar-header h2 {
        margin: 0;
        font-size: 16px;
        font-weight: 700;
        color: #1e293b;
        text-align: left;
    }
    .summary-pills {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }
    .stat-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 10px;
        border-radius: 999px;
        font-size: 12.5px;
        background: #e2e8f0;
        color: #334155;
        border: 1px solid #cbd5e1;
    }
    .stat-pill.good {
        background: #dcfce7;
        color: #166534;
        border-color: #bbf7d0;
    }
    .stat-pill.warn {
        background: #fef3c7;
        color: #92400e;
        border-color: #fde68a;
    }
    .stat-pill.attention {
        background: #ffedd5;
        color: #9a3412;
        border-color: #fb923c;
        font-weight: 700;
    }
    .stat-pill.bad {
        background: #fee2e2;
        color: #991b1b;
        border-color: #fecaca;
    }
    .stat-pill.muted {
        background: #f1f5f9;
        color: #64748b;
        border-color: #e2e8f0;
    }
    .admin-header-btns {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .tuning-btn {
        padding: 6px 12px;
        border: 1px solid #207770;
        background: #ffffff;
        color: #207770;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
    }
    .tuning-btn:hover {
        background: #f0fdfa;
    }
    .ctx-sep {
        border-top: 1px solid #e2e8f0;
        margin-top: 2px;
        padding-top: 8px;
    }
    .add-btn {
        padding: 6px 12px;
        border: 1px dashed #207770;
        background: #f0fdfa;
        color: #207770;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
    }
    .admin-panel {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        padding: 10px 12px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        margin-bottom: 10px;
    }
    .admin-panel input {
        padding: 6px 9px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        font-size: 13px;
    }
    .input-sm {
        width: 64px;
    }
    .printer-cards {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(185px, 1fr));
        gap: 8px;
    }
    .pcard {
        border: 2px solid #e2e8f0;
        border-radius: 10px;
        padding: 7px 10px;
        background: #ffffff;
        display: flex;
        flex-direction: column;
        gap: 4px;
        transition: border-color 0.15s, box-shadow 0.15s, transform 0.1s;
    }
    .pcard.ready {
        cursor: pointer;
        border-color: #bbf7d0;
    }
    .pcard.ready:hover {
        border-color: #2c772d;
        transform: translateY(-1px);
    }
    .pcard.selected {
        border-color: #2c772d;
        background: #f0fdf4;
        box-shadow: 0 0 0 3px rgba(44, 119, 45, 0.15);
    }
    .pcard.printing {
        border-color: #fde68a;
        background: #fffbeb;
    }
    .pcard.paused {
        border-color: #f97316;
        background: #fff7ed;
        box-shadow: 0 0 0 2px rgba(249, 115, 22, 0.2);
    }
    .pcard.offline {
        opacity: 0.65;
        background: #f8fafc;
    }
    .pcard-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
    }
    .pcard-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-weight: 700;
        font-size: 14px;
        color: #0f172a;
    }
    .pnum {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 24px;
        height: 22px;
        padding: 0 5px;
        border-radius: 6px;
        background: #e2e8f0;
        color: #334155;
        font-size: 12px;
    }
    .pcard.selected .pnum {
        background: #2c772d;
        color: #ffffff;
    }
    .badge {
        font-size: 11px;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 999px;
        background: #e2e8f0;
        color: #475569;
        white-space: nowrap;
    }
    .badge.ready {
        background: #dcfce7;
        color: #166534;
    }
    .badge.printing {
        background: #fef3c7;
        color: #92400e;
    }
    .badge.paused {
        background: #ea580c;
        color: #ffffff;
    }
    .pause-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 6px;
        border-radius: 6px;
        background: #ffedd5;
        border: 1px solid #fdba74;
        font-size: 11.5px;
        font-weight: 700;
        color: #9a3412;
    }
    .pause-reason {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .btn-resume {
        padding: 2px 7px;
        border: none;
        border-radius: 5px;
        background: #ea580c;
        color: #ffffff;
        font-size: 11px;
        font-weight: 700;
        font-family: inherit;
        cursor: pointer;
        flex-shrink: 0;
    }
    .btn-resume:hover:not(:disabled) {
        background: #c2410c;
    }
    .btn-resume:disabled {
        opacity: 0.6;
        cursor: wait;
    }
    .pcard-temps {
        display: flex;
        gap: 10px;
        font-size: 12px;
        color: #64748b;
    }
    .pcard-temps .heating {
        color: #c2410c;
        font-weight: 600;
    }
    .cmd-toast {
        font-size: 12px;
        font-weight: 600;
        padding: 3px 10px;
        border-radius: 999px;
    }
    .cmd-toast.ok {
        background: #ecfdf5;
        color: #065f46;
        border: 1px solid #a7f3d0;
    }
    .cmd-toast.err-toast {
        background: #fef2f2;
        color: #991b1b;
        border: 1px solid #fecaca;
    }
    .ctx-menu {
        position: fixed;
        z-index: 1000;
        min-width: 215px;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18);
        padding: 5px;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }
    .ctx-header {
        font-size: 11.5px;
        font-weight: 700;
        color: #475569;
        padding: 5px 8px 4px;
        border-bottom: 1px solid #e2e8f0;
        margin-bottom: 2px;
    }
    .ctx-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        padding: 7px 9px;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: #0f172a;
        font-size: 13px;
        font-weight: 600;
        text-align: left;
        cursor: pointer;
    }
    .ctx-item small {
        font-size: 11.5px;
        font-weight: 500;
        color: #64748b;
    }
    .ctx-item:hover:not(:disabled) {
        background: #f0fdfa;
        color: #115e59;
    }
    .ctx-item:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }
    .ctx-note {
        font-size: 11px;
        color: #64748b;
        padding: 4px 8px 2px;
    }
    .progress-wrap {
        height: 6px;
        border-radius: 999px;
        background: #fde68a;
        overflow: hidden;
    }
    .progress-fill {
        height: 100%;
        background: #d97706;
        border-radius: 999px;
    }
    .progress-fill.paused-fill {
        background: #ea580c;
    }
    .print-meta {
        display: flex;
        justify-content: space-between;
        gap: 6px;
        font-size: 11.5px;
        color: #78350f;
    }
    .pfile {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .pleft {
        font-weight: 700;
        white-space: nowrap;
    }
    .admin-row {
        display: flex;
        gap: 10px;
        border-top: 1px solid #e2e8f0;
        padding-top: 6px;
        margin-top: 2px;
    }
    .link-btn {
        background: none;
        border: none;
        padding: 0;
        font-size: 12px;
        font-weight: 600;
        color: #207770;
        cursor: pointer;
    }
    .link-btn.danger {
        color: #b91c1c;
    }
    .edit-fields {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .edit-fields input {
        padding: 5px 8px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        font-size: 12.5px;
    }
    .edit-actions {
        display: flex;
        gap: 6px;
    }
    .btn-save {
        padding: 5px 12px;
        background: #2c772d;
        color: white;
        border: none;
        border-radius: 6px;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
    }
    .btn-cancel {
        padding: 5px 12px;
        background: #e2e8f0;
        color: #334155;
        border: none;
        border-radius: 6px;
        font-size: 12.5px;
        cursor: pointer;
    }
    .err {
        color: #b91c1c;
        font-size: 12px;
    }
</style>
