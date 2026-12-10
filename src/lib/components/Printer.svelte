<script lang="ts">
    import {fetchPrinters, fetchPrinterProfiles, printerProfiles, startUploadedStlPrint, isAdmin, adminUpdatePrinter, adminDeletePrinter} from "$lib/stores/printerStore";
    import {onMount, createEventDispatcher} from "svelte";
    import ChooseUploadedStlModal from "$lib/components/ChooseUploadedStlModal.svelte";
    import StlRenderer from "$lib/components/StlRenderer.svelte";

    export let printer;
    let showUploadedFilesModal = false;
    let file: File | null = null;
    let profile = 'profile1.ini';
    let scalePercent = 100;
    let message = '';

    let fileName = '';
    let uploadedFileName = '';
    let selectedFileChooserTab = 'stl';
    let uploading = false;

    let editing = false;
    let editName = '';
    let editIp = '';
    let editNumber: number | '' = '';
    let editError = '';

    function startEdit() {
        editName = printer.printer;
        editIp = printer.ip;
        editNumber = printer.number;
        editError = '';
        editing = true;
    }

    async function saveEdit() {
        const currentName = printer.printer;
        // An emptied number field leaves the number as it is.
        const number = Number.isFinite(Number(editNumber)) && editNumber !== '' ? Number(editNumber) : undefined;
        const result = await adminUpdatePrinter(currentName, { printer: editName, ip: editIp, number });
        if (result.success) {
            editing = false;
        } else {
            editError = result.message || 'Feil ved oppdatering';
        }
    }

    function cancelEdit() {
        editing = false;
    }

    async function handleDelete() {
        const name = printer.printer;
        if (confirm(`Er du sikker på at du vil fjerne ${name}?`)) {
            await adminDeletePrinter(name);
        }
    }

    const dispatch = createEventDispatcher();

    onMount(async () => {
        await fetchPrinterProfiles();
    });

    function doShowUploadedFiles() {
        showUploadedFilesModal = true;
    }

    function doHideUploadedFiles() {
        showUploadedFilesModal = false;
    }

    function selectUploadedFile(params) {
        console.log('Selected uploaded file:', params);
        let selectedFile = params.detail.file;
        uploadedFileName = null;
        uploadedFileName = selectedFile.name;
        console.log('UPLODED file name:', uploadedFileName);
    }

    const handleFileChange = () => {
        console.log(file.files);
        if (file.files.length > 0) {
            fileName = '';
            setTimeout(() => {
                fileName = file.files[0].name;
            }, 10);
        }
    };
    const uploadFile = async () => {
        message = 'Uploading...';
        uploading = true;

        const formData = new FormData();
        formData.append('file', file.files[0]);
        formData.append('profile', profile);
        formData.append('printer', JSON.stringify(printer));
        formData.append('scale', String(scalePercent / 100));

        try {
            const response = await fetch('/api/upload', {
                method: 'POST',
                body: formData
            });

            const data = await response.json();
            if (data.success) {
                message = data.message;
            } else {
                message = `Error: ${data.message}`;
            }

            // Refresh printer status
            //await refreshPrinterData();
        } catch (error) {
            message = `Error: ${error.message}`;
        }

        setTimeout(async () => {
            await fetchPrinters();
            uploading = false;
        }, 10000);

    };

    async function printPreviousFile() {
        console.log('Print previous file:', uploadedFileName);
        console.log('Selected printer:', printer);
        console.log('Selected profile:', profile);

        //TODO: call PrinterStore to print file
        if (uploadedFileName) {
            uploading = true;
            await startUploadedStlPrint(uploadedFileName, printer, profile, scalePercent / 100);

            setTimeout(async () => {
                await fetchPrinters();
                uploading = false;
            }, 10000);
        }
    }

    const refreshPrinterData = async () => {

        const response = await fetch(`/api/printer-status?printer=${printer.printer}`);
        const updatedPrinter = await response.json();
        console.log(updatedPrinter);
    };


</script>

{#if showUploadedFilesModal}
    <ChooseUploadedStlModal
            on:close={doHideUploadedFiles}
            on:uploadedFileChosen={selectUploadedFile}/>
{/if}

<div class="printer-box {printer.state.text === 'Operational' ? 'printer-box-green' : 'printer-box-red'}">
    <h3>Printer {printer.number}: {printer.printer}</h3>
    {#if $isAdmin && !editing}
        <div class="admin-controls">
            <button class="admin-btn edit-btn" on:click={startEdit} title="Rediger">&#9998;</button>
            <button class="admin-btn delete-btn" on:click={handleDelete} title="Fjern">&times;</button>
        </div>
    {/if}

    {#if editing}
        <div class="edit-form">
            <div class="printer-info-grid">
                <div class="printer-info-grid-left">Nr:</div>
                <div class="printer-info-grid-right"><input type="number" min="1" bind:value={editNumber} /></div>
                <div class="printer-info-grid-left">Navn:</div>
                <div class="printer-info-grid-right"><input type="text" bind:value={editName} /></div>
                <div class="printer-info-grid-left">IP:</div>
                <div class="printer-info-grid-right"><input type="text" bind:value={editIp} /></div>
                {#if editError}
                    <div class="printer-info-grid-two-span edit-error">{editError}</div>
                {/if}
                <div class="printer-info-grid-two-span edit-buttons">
                    <button class="save-btn" on:click={saveEdit}>Lagre</button>
                    <button class="cancel-btn" on:click={cancelEdit}>Avbryt</button>
                </div>
            </div>
        </div>
    {/if}
    <img src="/images/neptune4.jpg" alt="Printer"/>
    {#if uploading}
        <div class="spinning-indicator">
            <i class="fa-solid fa-spinner fa-spin fa-2xl"></i>
            <div>Laster opp fil...</div>
        </div>
    {:else}
        <div class="printer-info-grid">
            <div class="printer-info-grid-left">IP:</div>
            <div class="printer-info-grid-right">{printer.ip}</div>

            <div class="printer-info-grid-left">Status</div>
            <div class="printer-info-grid-right">
                <span class="badge {printer.state.text === 'Operational' ? 'badge-operational' : 'badge-non-operational'}">{printer.state.text}</span>
            </div>

            <div class="printer-info-grid-left">Platetemp (nå/mål):</div>
            <div class="printer-info-grid-right">{printer.temperature.bed.actual}°C / {printer.temperature.bed.target}°C
            </div>

            <div class="printer-info-grid-left">Printtemp (nå/mål):</div>
            <div class="printer-info-grid-right">{printer.temperature.tool0.actual}°C / {printer.temperature.tool0.target}°C
            </div>
        </div>

        {#if printer.state.text == 'Operational'}
            <h2>Print på {printer.printer}</h2>
            <div class="tab-list">
                <button class="tab-button {selectedFileChooserTab === 'stl' ? 'tab-button-selected': ''}"
                     on:click={() => selectedFileChooserTab = 'stl'}>
                    Last opp fil
                </button>
                <button class="tab-button {selectedFileChooserTab === 'uploaded' ? 'tab-button-selected': ''}"
                     on:click={() => selectedFileChooserTab = 'uploaded'}>
                    Velg tidligere fil
                </button>
            </div>

            {#if selectedFileChooserTab === 'stl'}
                <form class="upload-form" on:submit|preventDefault={uploadFile} on:change={handleFileChange}
                      enctype="multipart/form-data" method="POST">
                    <div class="printer-info-grid">
                        <div class="printer-info-grid-left">Last opp fil:</div>
                        <div class="printer-info-grid-right"><input type="file" bind:this={file} accept=".stl" required/><br/>
                        </div>

                        <div class="printer-info-grid-left">Slicerprofil:</div>
                        <div class="printer-info-grid-right">
                            <select bind:value={profile}>
                                {#each $printerProfiles as profile}
                                    <option value={profile.filename}>{profile.description}</option>
                                {/each}
                            </select>
                        </div>

                        <div class="printer-info-grid-left">Skalering: {scalePercent}%</div>
                        <div class="printer-info-grid-right">
                            <input type="range" min="25" max="300" step="1" bind:value={scalePercent} class="scale-slider"/>
                        </div>

                        {#if fileName}
                            <div class="printer-info-grid-left">Fil valgt:</div>
                            <div class="printer-info-grid-right">{fileName}</div>

                            <div class="stl-box printer-info-grid-two-span">
                                Forhåndsvisning:
                                <StlRenderer stlFile={file.files[0]} scale={scalePercent} />
                            </div>
                        {/if}

                        <div class="printer-info-grid-two-span">
                            <button class="upload-form-button" type="submit">Last opp, Slice og start printing!</button>
                        </div>
                    </div>
                </form>
            {:else if selectedFileChooserTab = 'uploaded'}
                <form class="upload-form" on:submit|preventDefault={printPreviousFile}>
                    <div class="printer-info-grid">
                        <div class="printer-info-grid-left">Velg fil:</div>
                        <div class="printer-info-grid-right">
                            <button class="show-use-uploaded-files-button" on:click={doShowUploadedFiles}>Velg en tidligere
                                opplastet fil
                            </button>
                        </div>

                        <div class="printer-info-grid-left">Slicerprofil:</div>
                        <div class="printer-info-grid-right">
                            <select bind:value={profile}>
                                {#each $printerProfiles as profile}
                                    <option value={profile.filename}>{profile.description}</option>
                                {/each}
                            </select>
                        </div>

                        <div class="printer-info-grid-left">Skalering: {scalePercent}%</div>
                        <div class="printer-info-grid-right">
                            <input type="range" min="25" max="300" step="1" bind:value={scalePercent} class="scale-slider"/>
                        </div>

                        {#if uploadedFileName}
                            <div class="printer-info-grid-left">Fil valgt:</div>
                            <div class="printer-info-grid-right">{uploadedFileName}</div>

                            <div class="stl-box printer-info-grid-two-span">
                                Forhåndsvisning:
                                <StlRenderer stlUrl="/api/stl/{uploadedFileName}" scale={scalePercent} />
                            </div>
                        {/if}

                        <div class="printer-info-grid-two-span">
                            <button class="upload-form-button" type="submit">Velg fil og start print!</button>
                        </div>
                    </div>
                </form>
            {/if}

            <div style="margin-top: 10px; color: green;">{message}</div>
        {:else if printer.state.text === 'Printing'}
            <div>
                <h3 class="printer-box-red">Utskrift på vei :)</h3>
                <div class="printer-info-grid">
                    <div class="printer-info-grid-left">Filen som printes:</div>
                    <div class="printer-info-grid-right">{printer.printStatus? printer.printStatus.filename : '...'}</div>

                    <div class="printer-info-grid-left">Fremdrift:</div>
                    <div class="printer-info-grid-right">{printer.printStatus ? Math.floor(printer.printStatus.progress * 100) : '...'}%</div>

                    <div class="printer-info-grid-left">Tid benyttet:</div>
                    <div class="printer-info-grid-right">{printer.printStatus ? Math.ceil(printer.printStatus.printDuration / 60)  : '...'} minutter</div>

                    <div class="printer-info-grid-left">Tid igjen:</div>
                    <div class="printer-info-grid-right">{printer.printStatus ? Math.ceil(((printer.printStatus.printDuration / printer.printStatus.progress) - printer.printStatus.printDuration) / 60) : '...'} minutter</div>
                </div>
            </div>
        {:else}
            <div>
                <h3 class="printer-box-red">Printer er ikke operativ</h3>
                <div class="printer-info-grid">
                    <div class="printer-info-grid-two-span">Printeren er ikke klar for å ta i mot nye filer. Printeren har
                        status {printer.state.text}.
                    </div>
                </div>
            </div>
        {/if}
    {/if}
</div>

<style>
    .stl-box {
        width: 100%;
        height: 300px;
    }

    .stl-box-full-screen {
        position: fixed;
        top: 0;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 100;
        height: 100vw;
    }

    .tab-list {
        display: flex;
        justify-content: center;
        margin-top: 10px;
        position: relative; /* Necessary for positioning the pseudo-elements */
        width: 100%;
    }

    .tab-list::before,
    .tab-list::after {
        content: '';
        position: absolute;
        bottom: 0;
        height: 1px;
        background-color: #ccc;
        width: 100%; /* Make the border span the entire width */
    }

    .tab-list::before {
        left: 0;
        margin-right: auto; /* Push it to the left of the first tab */
        width: calc(50% - 120px); /* Adjust this value based on your tab width */
    }

    .tab-list::after {
        right: 0;
        margin-left: auto; /* Push it to the right of the last tab */
        width: calc(50% - 120px); /* Adjust this value based on your tab width */
    }

    .tab-button {
        background-color: #fff;
        width: 120px;
        color: #000;
        padding: 10px;
        border: 1px solid transparent; /* Make borders transparent initially */
        border-bottom: 1px solid #ccc; /* Add a bottom border */
        border-radius: 0; /* Ensure no rounded corners */
        cursor: pointer;
    }

    .tab-button-selected {
        border: 1px solid #ccc; /* Add borders to the selected button */
        border-top: 4px solid #2c772d;
        border-bottom: 0; /* Remove the bottom border from the selected button */
        border-radius: 3px 3px 0 0; /* Optional: Round top corners of selected tab */
    }


    .printer-box {
        border: 1px solid black;
        margin: 10px;
        position: relative;
    }

    .admin-controls {
        position: absolute;
        top: 5px;
        right: 5px;
        display: flex;
        gap: 5px;
    }

    .admin-btn {
        background: rgba(255, 255, 255, 0.9);
        border: 1px solid #ccc;
        border-radius: 4px;
        cursor: pointer;
        font-size: 18px;
        width: 32px;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
    }

    .delete-btn:hover {
        background: #b05555;
        color: white;
    }

    .edit-btn:hover {
        background: #2c772d;
        color: white;
    }

    .edit-form {
        padding: 10px;
        background: #f9f9f9;
        border-top: 1px solid #ccc;
    }

    .edit-form input {
        width: 100%;
        padding: 6px;
        border: 1px solid #ccc;
        border-radius: 4px;
        box-sizing: border-box;
    }

    .edit-error {
        color: #b05555;
        font-size: 14px;
    }

    .edit-buttons {
        display: flex;
        gap: 10px;
        margin-top: 10px;
    }

    .save-btn {
        background: #2c772d;
        color: white;
        border: none;
        border-radius: 4px;
        padding: 8px 20px;
        cursor: pointer;
    }

    .cancel-btn {
        background: #ccc;
        border: none;
        border-radius: 4px;
        padding: 8px 20px;
        cursor: pointer;
    }

    .printer-box img {
        width: 40%;
        height: auto;
        margin-left: 25%;
    }

    .printer-box h3 {
        font-size: 22px;
        margin-top: 0;
        margin-bottom: 20px;
        padding: 5px;
        text-align: center;
    }

    .printer-box-green h3 {
        background-color: #2c772d;
        color: #fff;
    }

    .printer-box-red h3 {
        background-color: #b05555;
        color: #fff;
    }

    h3.printer-box-yellow {
        background-color: #85843b;
        color: #fff;
    }

    .printer-box h2 {
        font-size: 22px;
        margin-top: 0;
        margin-bottom: 0;
        padding: 5px;
        background-color: #2c772d;
        color: #fff;
        text-align: center;
    }

    .printer-info-grid {
        display: grid;
        grid-template-columns: 200px 1fr;
        row-gap: 6px;
        padding: 10px;
    }

    .printer-info-grid-two-span {
        grid-column: 1 / span 2;
    }

    .upload-form {
        padding: 10px;
    }

    .upload-form input[type="file"] {
        width: 96%;
    }

    /* style the file input button as a material design button */
    .upload-form input[type="file"]::-webkit-file-upload-button {
        border: 1px solid #ccc;
        border-radius: 5px;
        padding: 8px 25px 8px 25px;
        background-color: #2c772d;
        color: #fff;
        font-size: 15px;
        width: 100%;
    }

    .upload-form select {
        /* style as material design */
        border: 1px solid #ccc;
        border-radius: 5px;
        padding: 5px;
        width: 100%;
    }

    .scale-slider {
        width: 100%;
        accent-color: #2c772d;
    }

    .upload-form-button {
        /* style as material design */
        border: 1px solid #ccc;
        border-radius: 15px;
        padding: 15px;
        width: 100%;
        background-color: #2c772d;
        color: #fff;
        font-size: 15px;
        margin-top: 25px;
    }

    .show-use-uploaded-files-button {
        border: 1px solid #ccc;
        border-radius: 5px;
        padding: 8px 25px 8px 25px;
        background-color: #2c772d;
        color: #fff;
        font-size: 15px;
        width: 100%;
        margin-top: 0;
    }

    .badge {
        padding: 5px;
        border-radius: 5px;
        color: #fff;
        font-size: 15px;
    }

    .badge-operational {
        background-color: #2c772d;
    }

    .badge-non-operational {
        background-color: #b05555;
    }
</style>