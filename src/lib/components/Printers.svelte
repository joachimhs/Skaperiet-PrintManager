<script lang="ts">
    import {fetchPrinters, printers, updatePrinters, isAdmin, adminAddPrinter} from '$lib/stores/printerStore';
    import {createEventDispatcher, onMount} from 'svelte';
    import Printer from './Printer.svelte';

    const dispatch = createEventDispatcher();

    let showAddForm = false;
    let newName = '';
    let newIp = '';
    let newNumber: number | '' = '';
    let addError = '';

    function showUploadedFilesModal(params) {
        console.log('Printers params:', params);
        let data = { profile: params.detail.profile, printer: params.detail.printer };
        dispatch('showUploadedFilesModal', data);
    }

    async function handleAddPrinter() {
        addError = '';
        if (!newName || !newIp) {
            addError = 'Navn og IP er påkrevd';
            return;
        }
        // An empty number field means "next free number".
        const number = Number.isFinite(Number(newNumber)) && newNumber !== '' ? Number(newNumber) : undefined;
        const result = await adminAddPrinter(newName, newIp, number);
        if (result.success) {
            newName = '';
            newIp = '';
            newNumber = '';
            showAddForm = false;
        } else {
            addError = result.message || 'Feil ved oppretting';
        }
    }

    onMount(async () => {
        await fetchPrinters();
        setInterval(async () => {
            await updatePrinters()
        }, 25000);
    });
</script>

<div class="printer-grid">
    {#each $printers as printer (printer.number)}
        <Printer {printer}
            on:showUploadedFilesModal={showUploadedFilesModal}/>
    {/each}
</div>

{#if $isAdmin}
    <div class="add-printer-section">
        {#if showAddForm}
            <div class="add-printer-form">
                <h3>Legg til printer</h3>
                <div class="add-form-grid">
                    <label>Nr:</label>
                    <input type="number" min="1" bind:value={newNumber} placeholder="neste ledige" />
                    <label>Navn:</label>
                    <input type="text" bind:value={newName} placeholder="f.eks. neptune6" />
                    <label>IP:</label>
                    <input type="text" bind:value={newIp} placeholder="f.eks. 192.168.68.57:7125" />
                </div>
                {#if addError}
                    <div class="add-error">{addError}</div>
                {/if}
                <div class="add-form-buttons">
                    <button class="add-save-btn" on:click={handleAddPrinter}>Legg til</button>
                    <button class="add-cancel-btn" on:click={() => { showAddForm = false; addError = ''; }}>Avbryt</button>
                </div>
            </div>
        {:else}
            <button class="add-printer-btn" on:click={() => showAddForm = true}>+ Legg til printer</button>
        {/if}
    </div>
{/if}

<style>
    .printer-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(350px, 1fr));
        gap: 20px;
    }

    .add-printer-section {
        margin: 20px 10px;
    }

    .add-printer-btn {
        width: 100%;
        padding: 15px;
        background-color: rgba(44, 119, 45, 0.3);
        color: #2c772d;
        border: 2px dashed #2c772d;
        border-radius: 8px;
        font-size: 16px;
        cursor: pointer;
    }

    .add-printer-btn:hover {
        background-color: rgba(44, 119, 45, 0.5);
    }

    .add-printer-form {
        border: 1px solid #ccc;
        border-radius: 8px;
        padding: 20px;
        background: #f9f9f9;
    }

    .add-printer-form h3 {
        margin-top: 0;
        margin-bottom: 15px;
    }

    .add-form-grid {
        display: grid;
        grid-template-columns: 80px 1fr;
        gap: 10px;
        align-items: center;
    }

    .add-form-grid input {
        padding: 8px;
        border: 1px solid #ccc;
        border-radius: 4px;
    }

    .add-error {
        color: #b05555;
        margin-top: 10px;
    }

    .add-form-buttons {
        display: flex;
        gap: 10px;
        margin-top: 15px;
    }

    .add-save-btn {
        background: #2c772d;
        color: white;
        border: none;
        border-radius: 4px;
        padding: 10px 25px;
        cursor: pointer;
        font-size: 15px;
    }

    .add-cancel-btn {
        background: #ccc;
        border: none;
        border-radius: 4px;
        padding: 10px 25px;
        cursor: pointer;
        font-size: 15px;
    }
</style>
