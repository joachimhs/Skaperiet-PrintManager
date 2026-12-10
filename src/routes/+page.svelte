<script lang="ts">
    import {fetchPrinterProfiles, printerProfiles, isAdmin, checkAuthStatus, adminLogout} from "$lib/stores/printerStore";
    import {onMount} from "svelte";
    import Printers from '$lib/components/Printers.svelte';
    import UploadedFiles from "$lib/components/UploadedFiles.svelte";
    import ChooseUploadedStlModal from "$lib/components/ChooseUploadedStlModal.svelte";
    import type {PrinterProfile} from "$lib/types/PrinterProfile";
    import StlRenderer from "$lib/components/StlRenderer.svelte";
    import LoginModal from "$lib/components/LoginModal.svelte";
    import PrinterSummary from "$lib/components/PrinterSummary.svelte";

    let showUploadedFilesModal = false;
    let selectedPrinterProfile: PrinterProfile | null = null;
    let selectedPrinter: Printer | null = null;
    let showLoginModal = false;

    onMount(async () => {
        await fetchPrinterProfiles();
        await checkAuthStatus();
    });

    function doShowUploadedFiles(params) {
        console.log('Page params:', params);
        selectedPrinterProfile = params.detail.profile;
        selectedPrinter = params.detail.printer;
        showUploadedFilesModal = true;
    }

    function doHideUploadedFiles() {
        selectedPrinterProfile = null;
        selectedPrinter = null;
        showUploadedFilesModal = false;
    }

    function printUploadedFile(params) {
        let selectedFile = params.detail.file;
    }

    function handleLockClick() {
        if ($isAdmin) {
            adminLogout();
        } else {
            showLoginModal = true;
        }
    }
</script>

<main>
    <div class="header-short">
        <div class="header-links-short">
            <div class="header-links-left"><a href="/"><img src="/images/skaperiet_logo_white.png"></a></div>
            <div class="header-links-center">&nbsp;</div>
            <div class="header-links-right">
                <button class="lock-button" on:click={handleLockClick} title={$isAdmin ? 'Logg ut' : 'Admin'}>
                    {#if $isAdmin}
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>
                    {:else}
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                    {/if}
                </button>
            </div>
        </div>
    </div>
    <div class="page-content">
        <PrinterSummary/>

        <ol class="steps">
            <li><span class="step-title">Velg en ledig printer</span> Grønt kort med status "Operational".</li>
            <li><span class="step-title">Velg STL-fil og profil</span> Filen slices med PrusaSlicer 2.5.0 før den sendes.</li>
            <li><span class="step-title">Trykk "Last opp, Slice og start printing!"</span> Printeren starter selv.</li>
        </ol>

        <p class="note">
            <span class="strong">Husk fargen:</span> vil du ha en annen farge enn den som står i printeren nå, må du
            bytte plasten på printeren før du laster opp filen.
        </p>

        <details class="profiles">
            <summary>Hvilken slicerprofil skal jeg velge?</summary>
            <ul>
                {#each $printerProfiles as profile}
                    <li><span class="strong">{profile.description}</span> — {profile.longDescription}</li>
                {/each}
            </ul>
        </details>

        <Printers/>
    </div>
</main>

{#if showLoginModal}
    <LoginModal on:close={() => showLoginModal = false} />
{/if}

<style>
    .stl-area {
        width: 500px;
        height: 500px;
    }
    :global(body) {
        font-family: sans-serif;
        line-height: 1.15;
        font-weight: 100;
        width: 100vw;
        overflow-x: hidden;
        margin: 0;
    }

    .strong {
        font-weight: bold;
    }

    .page-content {
        padding: 10px 20px 20px 20px;
    }

    .steps {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
        gap: 10px;
        margin: 0 0 15px 0;
        padding-left: 20px;
    }

    .steps li {
        padding-right: 15px;
    }

    .step-title {
        display: block;
        font-weight: bold;
    }

    .note {
        border-left: 4px solid #b05555;
        background: #fdf5f5;
        margin: 0 0 15px 0;
        padding: 10px 15px;
    }

    .profiles {
        margin-bottom: 25px;
    }

    .profiles summary {
        cursor: pointer;
        font-weight: bold;
    }

    .profiles ul {
        margin: 10px 0 0 0;
    }

    h2 {
        margin-top: 0;
        text-align: center;
    }

    .header-short {
        color: rgb(255, 255, 255);
        line-height: 50px;
        z-index: 100;
        padding: 10px 20px 10px 10px;
        background: 0% 0% / cover no-repeat rgb(32, 119, 112);
    }

    .header-links-short {
        display: grid;
        grid-template-columns: 25vw 25vw 1fr;
    }

    .header-links-left {
        color: rgb(255, 255, 255);
    }

    .header-links-left img {
        color: rgb(255, 255, 255);
        float: left;
        height: 50px;
    }

    .header-links-center {
        text-align: right;
        font-size: clamp(15px, 2vw, 25px);
        color: rgba(255, 255, 255, 0.68);
    }

    .header-links-right {
        display: flex;
        justify-content: flex-end;
        align-items: center;
    }

    .lock-button {
        background: none;
        border: none;
        color: rgba(255, 255, 255, 0.8);
        cursor: pointer;
        padding: 5px;
        display: flex;
        align-items: center;
    }

    .lock-button:hover {
        color: white;
    }

    .header-short::after {
        content: "- Skaperverksted på alvor! -";
        position: absolute;
        color: rgba(255, 255, 255, 0.68);
        top: -40px;
        left: calc(-320px + 50vw);
        z-index: 0;
        font-size: clamp(15px, 2vw, 25px);
        width: 350px;
        text-align: center;
        margin: 3rem;
    }
</style>