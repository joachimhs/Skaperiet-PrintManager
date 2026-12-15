<script lang="ts">
    import { createEventDispatcher, onMount, tick } from 'svelte';
    import { buildStudentFilenameBase, sanitizeFilenameSegment } from '$lib/sanitizeFilename';

    export let originalFilename: string = '';

    const dispatch = createEventDispatcher<{
        confirm: { firstName: string; projectName: string; baseName: string };
        cancel: void;
    }>();

    let firstName = '';
    let projectName = '';
    let firstNameInput: HTMLInputElement | null = null;
    let projectNameInput: HTMLInputElement | null = null;
    let validationError = '';

    $: cleanFirst = sanitizeFilenameSegment(firstName);
    $: cleanProject = sanitizeFilenameSegment(projectName);
    $: cleanOriginal = sanitizeFilenameSegment(originalFilename.replace(/\.stl$/i, ''));
    $: previewBase = (() => {
        if (!cleanFirst || !cleanProject) return '';
        const prefix = buildStudentFilenameBase(firstName, projectName);
        if (!cleanOriginal || cleanOriginal.toLowerCase() === cleanProject.toLowerCase()) {
            return prefix;
        }
        return `${prefix}_${cleanOriginal}`.slice(0, 80).replace(/[_-]+$/g, '');
    })();
    $: canConfirm = cleanFirst.length > 0 && cleanProject.length > 0;

    onMount(async () => {
        await tick();
        firstNameInput?.focus();
    });

    function handleSubmit() {
        if (!cleanFirst) {
            validationError = 'Skriv inn fornavnet ditt (minst én bokstav eller ett tall).';
            firstNameInput?.focus();
            return;
        }
        if (!cleanProject) {
            validationError = 'Skriv inn et prosjektnavn (minst én bokstav eller ett tall).';
            projectNameInput?.focus();
            return;
        }
        validationError = '';
        dispatch('confirm', {
            firstName: firstName.trim(),
            projectName: projectName.trim(),
            baseName: previewBase,
        });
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
        aria-labelledby="student-filename-title"
        on:click|stopPropagation
        on:keydown|stopPropagation
    >
        <div class="modal-header">
            <h3 id="student-filename-title">Navn på 3D-utskrift</h3>
            <button type="button" class="close-btn" on:click={handleCancel} aria-label="Lukk">
                ×
            </button>
        </div>

        <p class="modal-sub">
            Skriv inn fornavnet ditt og et prosjektnavn, så blir det en del av filnavnet på skriveren.
            {#if originalFilename}
                <span class="orig-file">Valgt fil: <strong>{originalFilename}</strong></span>
            {/if}
        </p>

        <form on:submit|preventDefault={handleSubmit}>
            <div class="field">
                <label for="pm-student-firstname">Fornavn <span class="req">*</span></label>
                <input
                    id="pm-student-firstname"
                    bind:this={firstNameInput}
                    type="text"
                    bind:value={firstName}
                    placeholder="F.eks. Joachim"
                    maxlength="40"
                    autocomplete="off"
                    on:input={() => (validationError = '')}
                />
            </div>

            <div class="field">
                <label for="pm-student-project">Prosjektnavn <span class="req">*</span></label>
                <input
                    id="pm-student-project"
                    bind:this={projectNameInput}
                    type="text"
                    bind:value={projectName}
                    placeholder="F.eks. Nøkkelring eller Drage"
                    maxlength="50"
                    autocomplete="off"
                    on:input={() => (validationError = '')}
                />
            </div>

            {#if validationError}
                <div class="error-msg">{validationError}</div>
            {/if}

            <div class="preview-box" class:empty={!previewBase}>
                <span class="preview-label">Endelig filnavn:</span>
                {#if previewBase}
                    <code>{previewBase}.stl</code>
                    <span class="preview-sep">/</span>
                    <code>{previewBase}.gcode</code>
                {:else}
                    <span class="preview-placeholder">Skriv inn fornavn og prosjektnavn for å se filnavn …</span>
                {/if}
            </div>

            <div class="modal-actions">
                <button type="button" class="btn-secondary" on:click={handleCancel}>Avbryt</button>
                <button type="submit" class="btn-primary" disabled={!canConfirm}>
                    Bruk filnavn
                </button>
            </div>
        </form>
    </div>
</div>

<style>
    .modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.55);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        z-index: 1000;
    }
    .modal-card {
        width: min(460px, 100%);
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
    .orig-file {
        display: block;
        margin-top: 4px;
        font-size: 12.5px;
        color: #64748b;
    }
    form {
        display: flex;
        flex-direction: column;
        gap: 12px;
    }
    .field {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .field label {
        font-size: 13px;
        font-weight: 600;
        color: #1e293b;
    }
    .req {
        color: #dc2626;
    }
    .field input {
        width: 100%;
        box-sizing: border-box;
        padding: 9px 11px;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        font-size: 14px;
        color: #0f172a;
        background: #ffffff;
    }
    .field input:focus {
        outline: 2px solid rgba(32, 119, 112, 0.25);
        border-color: #207770;
    }
    .error-msg {
        padding: 8px 10px;
        border-radius: 8px;
        background: #fef2f2;
        color: #991b1b;
        font-size: 12.5px;
    }
    .preview-box {
        padding: 9px 11px;
        border-radius: 8px;
        background: #f0fdfa;
        border: 1px solid #ccfbf1;
        font-size: 12.5px;
        color: #134e4a;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
        word-break: break-all;
    }
    .preview-box.empty {
        background: #f8fafc;
        border-color: #e2e8f0;
        color: #64748b;
    }
    .preview-label {
        font-weight: 600;
    }
    .preview-box code {
        background: #ffffff;
        border: 1px solid #99f6e4;
        padding: 1px 6px;
        border-radius: 5px;
        font-size: 12px;
        color: #0f766e;
    }
    .preview-sep {
        color: #94a3b8;
    }
    .preview-placeholder {
        font-style: italic;
    }
    .modal-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 4px;
    }
    .btn-primary,
    .btn-secondary {
        padding: 9px 16px;
        border-radius: 8px;
        font-size: 13.5px;
        font-weight: 700;
        border: none;
        cursor: pointer;
    }
    .btn-primary {
        background: #207770;
        color: #ffffff;
    }
    .btn-primary:hover:not(:disabled) {
        background: #1a635d;
    }
    .btn-primary:disabled {
        opacity: 0.5;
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
