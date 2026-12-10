<script lang="ts">
    import { createEventDispatcher } from 'svelte';
    import { adminLogin } from '$lib/stores/printerStore';

    const dispatch = createEventDispatcher();

    let password = '';
    let error = '';
    let loading = false;

    async function handleLogin() {
        error = '';
        loading = true;
        const result = await adminLogin(password);
        loading = false;

        if (result.success) {
            dispatch('close');
        } else {
            error = result.message || 'Feil passord';
        }
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === 'Escape') dispatch('close');
    }

    function handleBackdropClick(e: MouseEvent) {
        if (e.target === e.currentTarget) dispatch('close');
    }
</script>

<svelte:window on:keydown={handleKeydown} />

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="modal-backdrop" on:click={handleBackdropClick}>
    <div class="modal">
        <h3>Admin-innlogging</h3>
        <form on:submit|preventDefault={handleLogin}>
            <input
                type="password"
                bind:value={password}
                placeholder="Passord"
                autofocus
            />
            {#if error}
                <div class="error">{error}</div>
            {/if}
            <button type="submit" disabled={loading}>
                {loading ? 'Logger inn...' : 'Logg inn'}
            </button>
        </form>
    </div>
</div>

<style>
    .modal-backdrop {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.5);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 200;
    }

    .modal {
        background: white;
        padding: 30px;
        border-radius: 8px;
        min-width: 300px;
    }

    .modal h3 {
        margin-top: 0;
        margin-bottom: 20px;
        text-align: center;
    }

    .modal input {
        width: 100%;
        padding: 10px;
        border: 1px solid #ccc;
        border-radius: 5px;
        font-size: 16px;
        box-sizing: border-box;
    }

    .modal button {
        width: 100%;
        padding: 10px;
        margin-top: 15px;
        background-color: #2c772d;
        color: white;
        border: none;
        border-radius: 5px;
        font-size: 16px;
        cursor: pointer;
    }

    .modal button:disabled {
        opacity: 0.6;
        cursor: not-allowed;
    }

    .error {
        color: #b05555;
        margin-top: 10px;
        text-align: center;
    }
</style>
