<script lang="ts">
    import {
        fetchPrinters,
        updatePrinters,
        isAdmin,
        checkAuthStatus,
        adminLogout,
    } from '$lib/stores/printerStore';
    import { onMount, onDestroy } from 'svelte';
    import LoginModal from '$lib/components/LoginModal.svelte';
    import SlicerTuningModal from '$lib/components/SlicerTuningModal.svelte';
    import PrinterStatusBar from '$lib/components/PrinterStatusBar.svelte';
    import SlicerWorkbench from '$lib/components/SlicerWorkbench.svelte';

    let selectedPrinterName = '';
    let showLoginModal = false;
    let showTuningModal = false;
    let tuningInitialPrinter = '';
    let tuningVersion = 0;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    onMount(async () => {
        await Promise.all([fetchPrinters(), checkAuthStatus()]);
        pollTimer = setInterval(() => {
            updatePrinters();
        }, 25000);
    });

    onDestroy(() => {
        if (pollTimer) clearInterval(pollTimer);
    });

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
            <div class="header-links-left">
                <a href="/"><img src="/images/skaperiet_logo_white.png" alt="Skaperiet" /></a>
            </div>
            <div class="header-links-center">3D-printere &amp; Slicer</div>
            <div class="header-links-right">
                <a
                    href="/dashboard"
                    class="dashboard-link"
                    title="Åpne storskjerm-visning for projektor"
                >
                    📺 Dashboard
                </a>
                <button
                    type="button"
                    class="lock-button"
                    on:click={handleLockClick}
                    title={$isAdmin ? 'Logg ut (Admin)' : 'Admin-innlogging'}
                    aria-label={$isAdmin ? 'Logg ut' : 'Admin'}
                >
                    {#if $isAdmin}
                        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>
                    {:else}
                        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                    {/if}
                </button>
            </div>
        </div>
    </div>

    <div class="page-content">
        <PrinterStatusBar
            bind:selectedPrinterName
            on:openTuning={(e) => {
                tuningInitialPrinter = e.detail.printer;
                showTuningModal = true;
            }}
        />
        <SlicerWorkbench bind:selectedPrinterName {tuningVersion} />
    </div>
</main>

{#if showLoginModal}
    <LoginModal on:close={() => (showLoginModal = false)} />
{/if}

{#if showTuningModal && $isAdmin}
    <SlicerTuningModal
        initialPrinter={tuningInitialPrinter}
        on:close={() => (showTuningModal = false)}
        on:saved={() => (tuningVersion += 1)}
    />
{/if}

<style>
    :global(body) {
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        line-height: 1.3;
        width: 100%;
        overflow-x: hidden;
        margin: 0;
        background: #f1f5f9;
        color: #0f172a;
    }

    .page-content {
        max-width: 1280px;
        margin: 0 auto;
        padding: 10px 16px 18px 16px;
    }

    .header-short {
        color: #ffffff;
        padding: 6px 16px;
        background: rgb(32, 119, 112);
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.12);
    }

    .header-links-short {
        max-width: 1280px;
        margin: 0 auto;
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
    }

    .header-links-left img {
        display: block;
        height: 32px;
    }

    .header-links-center {
        text-align: center;
        font-size: clamp(16px, 2vw, 21px);
        font-weight: 600;
        color: rgba(255, 255, 255, 0.92);
    }

    .header-links-right {
        display: flex;
        justify-content: flex-end;
        align-items: center;
        gap: 8px;
    }

    .dashboard-link {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 10px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        font-size: 13px;
        font-weight: 600;
        text-decoration: none;
        white-space: nowrap;
    }

    .dashboard-link:hover {
        background: rgba(255, 255, 255, 0.24);
    }

    .lock-button {
        background: none;
        border: none;
        color: rgba(255, 255, 255, 0.85);
        cursor: pointer;
        padding: 6px;
        border-radius: 8px;
        display: flex;
        align-items: center;
    }

    .lock-button:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
    }
</style>
