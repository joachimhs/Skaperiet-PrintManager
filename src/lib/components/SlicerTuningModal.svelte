<script lang="ts">
    import { createEventDispatcher, onMount } from 'svelte';
    import {
        DEFAULT_SLICER_TUNING,
        type SlicerTuning,
        type SlicerTuningConfig,
    } from '$lib/slicerTuning';
    import type { PhysicalPrinter } from '$lib/server/printerStorage';

    /** Valgfri skriver som forhåndsvelges når modalen åpnes (f.eks. fra høyreklikk på en skriver). */
    export let initialPrinter: string = '';

    const dispatch = createEventDispatcher<{ close: void; saved: void }>();

    let loading = true;
    let saving = false;
    let error = '';
    let feedback = '';

    let config: SlicerTuningConfig = {
        default: { ...DEFAULT_SLICER_TUNING },
        printers: {},
    };
    let factoryDefaults: SlicerTuning = { ...DEFAULT_SLICER_TUNING };
    let physicalPrinters: PhysicalPrinter[] = [];

    /** Hvilken profil vi redigerer akkurat nå: '__default__' eller skrivernavn. */
    let sourceKey: string = '__default__';
    let draft: SlicerTuning = { ...DEFAULT_SLICER_TUNING };

    /** Hvilke mål som skal få innstillingene når vi trykker Lagre. */
    let saveToDefault = true;
    let selectedTargets: Record<string, boolean> = {};

    $: customPrintersSet = new Set(Object.keys(config.printers));
    $: isEditingCustomPrinter = sourceKey !== '__default__' && customPrintersSet.has(sourceKey);
    $: selectedCount =
        (saveToDefault ? 1 : 0) +
        Object.values(selectedTargets).filter(Boolean).length;

    function loadSourceIntoDraft(key: string) {
        sourceKey = key;
        if (key === '__default__') {
            draft = { ...config.default };
            saveToDefault = true;
            const next: Record<string, boolean> = {};
            for (const p of physicalPrinters) next[p.printer] = false;
            selectedTargets = next;
        } else {
            draft = { ...(config.printers[key] ?? config.default) };
            saveToDefault = false;
            const next: Record<string, boolean> = {};
            for (const p of physicalPrinters) next[p.printer] = p.printer === key;
            selectedTargets = next;
        }
        feedback = '';
        error = '';
    }

    function selectAllTargets() {
        saveToDefault = true;
        const next: Record<string, boolean> = {};
        for (const p of physicalPrinters) next[p.printer] = true;
        selectedTargets = next;
    }

    function selectOnlyCurrent() {
        if (sourceKey === '__default__') {
            saveToDefault = true;
            const next: Record<string, boolean> = {};
            for (const p of physicalPrinters) next[p.printer] = false;
            selectedTargets = next;
        } else {
            saveToDefault = false;
            const next: Record<string, boolean> = {};
            for (const p of physicalPrinters) next[p.printer] = p.printer === sourceKey;
            selectedTargets = next;
        }
    }

    function clearTargets() {
        saveToDefault = false;
        const next: Record<string, boolean> = {};
        for (const p of physicalPrinters) next[p.printer] = false;
        selectedTargets = next;
    }

    function loadFactoryDefaultsIntoDraft() {
        draft = { ...factoryDefaults };
        feedback = 'Lastet fabrikkstandard inn i skjemaet (trykk Lagre for å ta i bruk).';
        error = '';
    }

    async function handleSave() {
        if (saving || selectedCount === 0) return;
        saving = true;
        error = '';
        feedback = '';

        const targets = Object.entries(selectedTargets)
            .filter(([, checked]) => checked)
            .map(([name]) => name);

        try {
            const res = await fetch('/api/admin/slicer-tuning', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tuning: draft,
                    targets,
                    applyToDefault: saveToDefault,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?.success) {
                error = data?.message || 'Kunne ikke lagre innstillingene.';
                return;
            }
            config = data.config;
            const labelParts: string[] = [];
            if (saveToDefault) labelParts.push('Standardprofil');
            if (targets.length > 0) labelParts.push(`${targets.length} skriver${targets.length === 1 ? '' : 'e'}`);
            feedback = `Lagret til ${labelParts.join(' + ')}!`;
            dispatch('saved');
        } catch (err) {
            error = err instanceof Error ? err.message : 'Nettverksfeil ved lagring.';
        } finally {
            saving = false;
        }
    }

    async function handleRemoveOverride() {
        if (saving || sourceKey === '__default__') return;
        saving = true;
        error = '';
        feedback = '';
        try {
            const res = await fetch('/api/admin/slicer-tuning', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ printer: sourceKey }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?.success) {
                error = data?.message || 'Kunne ikke fjerne tilpasningen.';
                return;
            }
            config = data.config;
            draft = { ...config.default };
            feedback = `${sourceKey} bruker nå standardprofilen igjen.`;
            dispatch('saved');
        } catch (err) {
            error = err instanceof Error ? err.message : 'Nettverksfeil.';
        } finally {
            saving = false;
        }
    }

    onMount(async () => {
        try {
            const res = await fetch('/api/admin/slicer-tuning');
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?.success) {
                error = data?.message || 'Kunne ikke hente slicer-innstillinger.';
                return;
            }
            config = data.config;
            factoryDefaults = data.factoryDefaults ?? { ...DEFAULT_SLICER_TUNING };
            physicalPrinters = Array.isArray(data.printers) ? data.printers : [];
            const startKey =
                initialPrinter && physicalPrinters.some((p) => p.printer === initialPrinter)
                    ? initialPrinter
                    : '__default__';
            loadSourceIntoDraft(startKey);
        } catch (err) {
            error = err instanceof Error ? err.message : 'Nettverksfeil ved lasting.';
        } finally {
            loading = false;
        }
    });
</script>

<svelte:window
    on:keydown={(e) => {
        if (e.key === 'Escape') dispatch('close');
    }}
/>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="backdrop" on:click={() => dispatch('close')}>
    <div
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Finjuster slicer-profil"
        on:click|stopPropagation
    >
        <div class="modal-header">
            <div>
                <h2>⚙ Finjuster slicer-profil (Admin)</h2>
                <p class="subtitle">
                    Juster temperaturer, vegger, flyt og hastigheter per skriver eller for alle samlet.
                </p>
            </div>
            <button type="button" class="btn-close" on:click={() => dispatch('close')}>
                ✕ Lukk
            </button>
        </div>

        {#if loading}
            <div class="loading-box">Laster innstillinger …</div>
        {:else}
            <div class="modal-body">
                <!-- Velg hvilken profil du vil laste inn og redigere -->
                <div class="source-bar">
                    <label for="tuning-source">Last inn fra:</label>
                    <select
                        id="tuning-source"
                        value={sourceKey}
                        on:change={(e) => loadSourceIntoDraft(e.currentTarget.value)}
                    >
                        <option value="__default__">Standardprofil (brukes av alle uten eget oppsett & Akse)</option>
                        {#each physicalPrinters as p (p.printer)}
                            <option value={p.printer}>
                                #{p.number} — {p.printer}{customPrintersSet.has(p.printer) ? ' ★ (eget oppsett)' : ' (arver standard)'}
                            </option>
                        {/each}
                    </select>
                    <button
                        type="button"
                        class="btn-ghost"
                        on:click={loadFactoryDefaultsIntoDraft}
                    >
                        Fabrikkstandard
                    </button>
                    {#if isEditingCustomPrinter}
                        <button
                            type="button"
                            class="btn-danger-ghost"
                            disabled={saving}
                            on:click={handleRemoveOverride}
                        >
                            Fjern eget oppsett
                        </button>
                    {/if}
                </div>

                <!-- Parameter-grupper -->
                <div class="groups-grid">
                    <fieldset class="group">
                        <legend>Temperaturer (°C)</legend>
                        <div class="fields-2col">
                            <label>
                                <span>Dyse</span>
                                <input type="number" min="170" max="280" step="1" bind:value={draft.nozzle_temperature} />
                            </label>
                            <label>
                                <span>Dyse 1. lag</span>
                                <input type="number" min="170" max="280" step="1" bind:value={draft.nozzle_temperature_initial_layer} />
                            </label>
                            <label>
                                <span>Byggeplate</span>
                                <input type="number" min="0" max="110" step="1" bind:value={draft.bed_temperature} />
                            </label>
                            <label>
                                <span>Byggeplate 1. lag</span>
                                <input type="number" min="0" max="110" step="1" bind:value={draft.bed_temperature_initial_layer} />
                            </label>
                        </div>
                    </fieldset>

                    <fieldset class="group">
                        <legend>Vegger, lag &amp; flyt</legend>
                        <div class="fields-2col">
                            <label>
                                <span>Antall vegger</span>
                                <input type="number" min="1" max="10" step="1" bind:value={draft.wall_loops} />
                            </label>
                            <label>
                                <span>Topplag</span>
                                <input type="number" min="1" max="15" step="1" bind:value={draft.top_shell_layers} />
                            </label>
                            <label>
                                <span>Bunnlag</span>
                                <input type="number" min="1" max="15" step="1" bind:value={draft.bottom_shell_layers} />
                            </label>
                            <label>
                                <span>Flyt-faktor (flow)</span>
                                <input type="number" min="0.8" max="1.25" step="0.01" bind:value={draft.flow_ratio} />
                            </label>
                            <label>
                                <span>1. lag høyde (mm)</span>
                                <input type="number" min="0.1" max="0.4" step="0.02" bind:value={draft.first_layer_height} />
                            </label>
                            <label>
                                <span>Linjebredde (mm)</span>
                                <input type="number" min="0.3" max="0.8" step="0.01" bind:value={draft.line_width} />
                            </label>
                            <label>
                                <span>Infill-overlapp (%)</span>
                                <input type="number" min="0" max="60" step="1" bind:value={draft.infill_wall_overlap} />
                            </label>
                        </div>
                    </fieldset>

                    <fieldset class="group">
                        <legend>Hastigheter (mm/s)</legend>
                        <div class="fields-2col">
                            <label>
                                <span>Yttervegg</span>
                                <input type="number" min="20" max="300" step="5" bind:value={draft.print_speed} />
                            </label>
                            <label>
                                <span>Indrevegg</span>
                                <input type="number" min="20" max="350" step="5" bind:value={draft.inner_wall_speed} />
                            </label>
                            <label>
                                <span>Fyll (infill)</span>
                                <input type="number" min="20" max="350" step="5" bind:value={draft.sparse_infill_speed} />
                            </label>
                            <label>
                                <span>Solid fyll</span>
                                <input type="number" min="20" max="350" step="5" bind:value={draft.internal_solid_infill_speed} />
                            </label>
                            <label>
                                <span>Toppflate</span>
                                <input type="number" min="20" max="250" step="5" bind:value={draft.top_surface_speed} />
                            </label>
                            <label>
                                <span>Forflytning (travel)</span>
                                <input type="number" min="50" max="500" step="10" bind:value={draft.travel_speed} />
                            </label>
                            <label>
                                <span>1. lag (rolig)</span>
                                <input type="number" min="10" max="100" step="5" bind:value={draft.first_layer_speed} />
                            </label>
                            <label>
                                <span>1. lag fyll (rolig)</span>
                                <input type="number" min="10" max="120" step="5" bind:value={draft.initial_layer_infill_speed} />
                            </label>
                        </div>
                    </fieldset>

                    <fieldset class="group">
                        <legend>Retraction, vifte &amp; akselerasjon</legend>
                        <div class="fields-2col">
                            <label>
                                <span>Retract lengde (mm)</span>
                                <input type="number" min="0" max="8" step="0.1" bind:value={draft.retract_length} />
                            </label>
                            <label>
                                <span>Retract fart (mm/s)</span>
                                <input type="number" min="10" max="100" step="5" bind:value={draft.retract_speed} />
                            </label>
                            <label>
                                <span>Kjølevifte (%)</span>
                                <input type="number" min="0" max="100" step="5" bind:value={draft.fan_speed} />
                            </label>
                            <label>
                                <span>Vifte av første lag</span>
                                <input type="number" min="0" max="10" step="1" bind:value={draft.close_fan_the_first_x_layers} />
                            </label>
                            <label>
                                <span>Print-aksel. (mm/s²)</span>
                                <input type="number" min="500" max="10000" step="250" bind:value={draft.machine_accel_print} />
                            </label>
                            <label>
                                <span>Travel-aksel. (mm/s²)</span>
                                <input type="number" min="500" max="12000" step="250" bind:value={draft.machine_accel_travel} />
                            </label>
                        </div>
                    </fieldset>
                </div>

                <!-- Velg hvilke skrivere som skal få disse innstillingene -->
                <div class="targets-box">
                    <div class="targets-head">
                        <strong>Lagre disse innstillingene til:</strong>
                        <div class="target-quick">
                            <button type="button" class="link-btn" on:click={selectAllTargets}>Velg alle</button>
                            <button type="button" class="link-btn" on:click={selectOnlyCurrent}>Kun valgt kilde</button>
                            <button type="button" class="link-btn" on:click={clearTargets}>Ingen</button>
                        </div>
                    </div>
                    <div class="targets-list">
                        <label class="target-chip" class:checked={saveToDefault}>
                            <input type="checkbox" bind:checked={saveToDefault} />
                            <span>Standardprofil (fallback &amp; Akse)</span>
                        </label>
                        {#each physicalPrinters as p (p.printer)}
                            <label class="target-chip" class:checked={Boolean(selectedTargets[p.printer])}>
                                <input type="checkbox" bind:checked={selectedTargets[p.printer]} />
                                <span>
                                    #{p.number} {p.printer}
                                    {#if customPrintersSet.has(p.printer)}
                                        <em class="custom-dot" title="Har eget oppsett">★</em>
                                    {/if}
                                </span>
                            </label>
                        {/each}
                    </div>
                </div>

                {#if error}
                    <div class="alert error">{error}</div>
                {/if}
                {#if feedback}
                    <div class="alert ok">{feedback}</div>
                {/if}
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-secondary" on:click={() => dispatch('close')}>
                    Lukk
                </button>
                <button
                    type="button"
                    class="btn-primary"
                    disabled={saving || selectedCount === 0}
                    on:click={handleSave}
                >
                    {saving ? 'Lagrer …' : `Lagre til valgte (${selectedCount})`}
                </button>
            </div>
        {/if}
    </div>
</div>

<style>
    .backdrop {
        position: fixed;
        inset: 0;
        z-index: 1200;
        background: rgba(15, 23, 42, 0.55);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
    }
    .modal {
        width: min(920px, 100%);
        max-height: 92dvh;
        background: #ffffff;
        border-radius: 14px;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28);
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    .modal-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 18px;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fafc;
    }
    .modal-header h2 {
        margin: 0;
        font-size: 17px;
        font-weight: 700;
        color: #0f172a;
    }
    .subtitle {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #64748b;
    }
    .btn-close {
        padding: 6px 12px;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        background: #ffffff;
        color: #0f172a;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
    }
    .loading-box {
        padding: 40px;
        text-align: center;
        color: #475569;
    }
    .modal-body {
        padding: 14px 18px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 14px;
    }
    .source-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        background: #f0fdfa;
        border: 1px solid #ccfbf1;
        border-radius: 10px;
    }
    .source-bar label {
        font-size: 13px;
        font-weight: 700;
        color: #134e4a;
    }
    .source-bar select {
        flex: 1;
        min-width: 220px;
        padding: 6px 9px;
        border: 1px solid #99f6e4;
        border-radius: 8px;
        background: #ffffff;
        font-size: 13px;
        color: #0f172a;
    }
    .groups-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 12px;
    }
    @media (max-width: 720px) {
        .groups-grid {
            grid-template-columns: 1fr;
        }
    }
    .group {
        border: 1px solid #e2e8f0;
        border-radius: 10px;
        padding: 10px 12px;
        margin: 0;
        background: #ffffff;
    }
    .group legend {
        font-size: 12.5px;
        font-weight: 700;
        color: #0f172a;
        padding: 0 6px;
    }
    .fields-2col {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px 10px;
    }
    .fields-2col label {
        display: flex;
        flex-direction: column;
        gap: 3px;
        font-size: 12px;
        color: #475569;
        font-weight: 600;
    }
    .fields-2col input {
        padding: 5px 8px;
        border: 1px solid #cbd5e1;
        border-radius: 7px;
        font-size: 13px;
        font-weight: 600;
        color: #0f172a;
        width: 100%;
        box-sizing: border-box;
    }
    .targets-box {
        border: 1px solid #e2e8f0;
        border-radius: 10px;
        padding: 10px 12px;
        background: #f8fafc;
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .targets-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 13px;
        color: #0f172a;
    }
    .target-quick {
        display: flex;
        gap: 10px;
    }
    .link-btn {
        background: none;
        border: none;
        padding: 0;
        font-size: 12px;
        font-weight: 700;
        color: #207770;
        cursor: pointer;
    }
    .targets-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .target-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border-radius: 999px;
        border: 1px solid #cbd5e1;
        background: #ffffff;
        font-size: 12.5px;
        font-weight: 600;
        color: #334155;
        cursor: pointer;
    }
    .target-chip.checked {
        border-color: #207770;
        background: #f0fdfa;
        color: #115e59;
    }
    .custom-dot {
        font-style: normal;
        color: #d97706;
        margin-left: 2px;
    }
    .btn-ghost,
    .btn-danger-ghost {
        padding: 6px 10px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        background: #ffffff;
    }
    .btn-ghost {
        border: 1px solid #cbd5e1;
        color: #334155;
    }
    .btn-danger-ghost {
        border: 1px solid #fecaca;
        color: #b91c1c;
    }
    .alert {
        padding: 8px 11px;
        border-radius: 8px;
        font-size: 12.5px;
        font-weight: 600;
    }
    .alert.error {
        background: #fef2f2;
        color: #991b1b;
    }
    .alert.ok {
        background: #f0fdf4;
        color: #166534;
    }
    .modal-footer {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        padding: 12px 18px;
        border-top: 1px solid #e2e8f0;
        background: #f8fafc;
    }
    .btn-primary,
    .btn-secondary {
        padding: 8px 16px;
        border-radius: 9px;
        font-size: 13.5px;
        font-weight: 700;
        border: none;
        cursor: pointer;
    }
    .btn-primary {
        background: #207770;
        color: #ffffff;
    }
    .btn-primary:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .btn-secondary {
        background: #e2e8f0;
        color: #1e293b;
    }
</style>
