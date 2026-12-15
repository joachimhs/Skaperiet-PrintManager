<script lang="ts">
    import { createEventDispatcher } from 'svelte';

    export let printerLabel: string = '';
    export let filename: string = '';

    const dispatch = createEventDispatcher<{
        confirm: void;
        cancel: void;
    }>();

    let plateEmptyChecked = false;
    let colorChecked = false;

    $: canStart = plateEmptyChecked && colorChecked;

    function handleSubmit() {
        if (!canStart) return;
        dispatch('confirm');
    }

    function handleCancel() {
        dispatch('cancel');
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === 'Escape') {
            e.preventDefault();
            handleCancel();
        }
    }
</script>

<svelte:window on:keydown={handleKeydown} />

<div class="modal-backdrop" on:click={handleCancel} role="presentation">
    <div
        class="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preprint-check-title"
        on:click|stopPropagation
        on:keydown|stopPropagation
    >
        <div class="modal-header">
            <h3 id="preprint-check-title">Sjekk skriveren før start</h3>
            <button type="button" class="close-btn" on:click={handleCancel} aria-label="Lukk">
                ×
            </button>
        </div>

        <p class="modal-sub">
            Bekreft disse to punktene på
            {#if printerLabel}
                <strong>{printerLabel}</strong>
            {:else}
                skriveren
            {/if}
            før utskriften starter:
            {#if filename}
                <span class="file-hint">Fil: <code>{filename}</code></span>
            {/if}
        </p>

        <form on:submit|preventDefault={handleSubmit}>
            <label class="check-card important" class:checked={plateEmptyChecked}>
                <input type="checkbox" bind:checked={plateEmptyChecked} />
                <span class="check-text">
                    <strong>Viktig! Printplaten er helt tom</strong>
                    <small>
                        Jeg har sett på skriveren at det ikke ligger noen gammel figur eller
                        plastrester igjen på platen.
                    </small>
                </span>
            </label>

            <label class="check-card" class:checked={colorChecked}>
                <input type="checkbox" bind:checked={colorChecked} />
                <span class="check-text">
                    <strong>Riktig farge er satt i skriveren</strong>
                    <small>
                        Jeg har sjekket at plasten (filamentet) som står i skriveren har fargen jeg
                        ønsker.
                    </small>
                </span>
            </label>

            <div class="modal-actions">
                <button type="button" class="btn-secondary" on:click={handleCancel}>Avbryt</button>
                <button type="submit" class="btn-print" disabled={!canStart}>
                    ▶ Start utskrift
                </button>
            </div>
        </form>
    </div>
</div>

<style>
    .modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.58);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        z-index: 1000;
    }
    .modal-card {
        width: min(470px, 100%);
        background: #ffffff;
        border-radius: 14px;
        padding: 20px 22px;
        box-shadow: 0 20px 50px rgba(15, 23, 42, 0.25);
        color: #0f172a;
    }
    .modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 6px;
    }
    .modal-header h3 {
        margin: 0;
        font-size: 18px;
        font-weight: 700;
        color: #0f172a;
    }
    .close-btn {
        background: none;
        border: none;
        font-size: 22px;
        line-height: 1;
        color: #64748b;
        cursor: pointer;
        padding: 2px 6px;
        border-radius: 6px;
    }
    .close-btn:hover {
        background: #f1f5f9;
        color: #0f172a;
    }
    .modal-sub {
        margin: 0 0 14px 0;
        font-size: 13.5px;
        line-height: 1.45;
        color: #475569;
    }
    .file-hint {
        display: block;
        margin-top: 4px;
        font-size: 12.5px;
        color: #64748b;
    }
    .file-hint code {
        background: #f1f5f9;
        padding: 1px 6px;
        border-radius: 5px;
        font-size: 12px;
        color: #0f172a;
    }
    form {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .check-card {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 11px 12px;
        border-radius: 10px;
        border: 1.5px solid #cbd5e1;
        background: #f8fafc;
        cursor: pointer;
        transition: border-color 0.12s, background 0.12s;
    }
    .check-card.important {
        border-color: #f59e0b;
        background: #fffbeb;
    }
    .check-card.checked {
        border-color: #207770;
        background: #f0fdfa;
    }
    .check-card input[type='checkbox'] {
        width: 18px;
        height: 18px;
        margin-top: 2px;
        flex-shrink: 0;
        accent-color: #207770;
        cursor: pointer;
    }
    .check-text {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }
    .check-text strong {
        font-size: 13.5px;
        color: #0f172a;
    }
    .check-card.important:not(.checked) .check-text strong {
        color: #92400e;
    }
    .check-text small {
        font-size: 12px;
        line-height: 1.35;
        color: #475569;
    }
    .modal-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 6px;
    }
    .btn-print,
    .btn-secondary {
        padding: 9px 16px;
        border-radius: 8px;
        font-size: 13.5px;
        font-weight: 700;
        border: none;
        cursor: pointer;
    }
    .btn-print {
        background: #2c772d;
        color: #ffffff;
    }
    .btn-print:hover:not(:disabled) {
        background: #236124;
    }
    .btn-print:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }
    .btn-secondary {
        background: #e2e8f0;
        color: #1e293b;
    }
    .btn-secondary:hover {
        background: #cbd5e1;
    }
</style>
