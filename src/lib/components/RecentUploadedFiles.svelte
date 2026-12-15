<script lang="ts">
    import { createEventDispatcher } from 'svelte';
    import type { UploadedFile } from '$lib/types/UploadedFile';

    export let files: UploadedFile[] = [];
    export let loading: boolean = false;
    export let maxItems: number = 6;

    const dispatch = createEventDispatcher<{
        select: { name: string };
        refresh: void;
        showAll: void;
    }>();

    $: recentFiles = files.slice(0, maxItems);

    const timeFmt = new Intl.DateTimeFormat('nb-NO', {
        hour: '2-digit',
        minute: '2-digit',
    });
    const sameYearFmt = new Intl.DateTimeFormat('nb-NO', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
    const fullDateFmt = new Intl.DateTimeFormat('nb-NO', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });

    function isFresh(file: UploadedFile): boolean {
        if (typeof file.mtimeMs !== 'number' || !Number.isFinite(file.mtimeMs)) return false;
        return Date.now() - file.mtimeMs < 15 * 60 * 1000;
    }

    function formatRelativeTime(file: UploadedFile): string {
        if (typeof file.mtimeMs === 'number' && Number.isFinite(file.mtimeMs) && file.mtimeMs > 0) {
            const diffMs = Date.now() - file.mtimeMs;
            if (diffMs >= 0 && diffMs < 60_000) return 'Akkurat nå';
            if (diffMs >= 60_000 && diffMs < 60 * 60_000) {
                const mins = Math.floor(diffMs / 60_000);
                return `For ${mins} min siden`;
            }
            const d = new Date(file.mtimeMs);
            const now = new Date();
            const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            const startOfFileDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
            const dayDiff = Math.round((startOfToday - startOfFileDay) / 86_400_000);

            if (dayDiff === 0) return `I dag ${timeFmt.format(d)}`;
            if (dayDiff === 1) return `I går ${timeFmt.format(d)}`;
            if (d.getFullYear() === now.getFullYear()) return sameYearFmt.format(d);
            return fullDateFmt.format(d);
        }
        return file.createdDate ?? '';
    }

    function formatFileSize(bytes?: number): string {
        if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) {
            const kb = bytes / 1024;
            return `${kb.toFixed(kb < 10 ? 1 : 0).replace('.', ',')} KB`;
        }
        const mb = bytes / (1024 * 1024);
        return `${mb.toFixed(1).replace('.', ',')} MB`;
    }
</script>

{#if recentFiles.length > 0}
    <div class="recent-panel">
        <div class="recent-head">
            <div class="recent-title-wrap">
                <h3>Nylig innsendte filer</h3>
                <span class="recent-sub">Sendt fra Akse eller lastet opp tidligere</span>
            </div>
            <div class="recent-actions">
                <button
                    type="button"
                    class="btn-link"
                    disabled={loading}
                    on:click={() => dispatch('refresh')}
                    title="Se etter nye innsendte filer"
                >
                    {loading ? 'Oppdaterer …' : '↻ Oppdater'}
                </button>
                {#if files.length > maxItems}
                    <button
                        type="button"
                        class="btn-link"
                        on:click={() => dispatch('showAll')}
                    >
                        Søk i alle ({files.length})
                    </button>
                {/if}
            </div>
        </div>

        <div class="recent-grid">
            {#each recentFiles as f (f.name)}
                {@const fresh = isFresh(f)}
                {@const dateLabel = formatRelativeTime(f)}
                {@const sizeLabel = formatFileSize(f.sizeBytes)}
                <button
                    type="button"
                    class="recent-card"
                    class:fresh
                    title={f.createdDate ? `${f.name} — ${f.createdDate}` : f.name}
                    on:click={() => dispatch('select', { name: f.name })}
                >
                    <div class="card-top">
                        <span class="card-name">{f.name}</span>
                        {#if fresh}
                            <span class="fresh-badge">Ny</span>
                        {/if}
                    </div>
                    <div class="card-meta">
                        {#if dateLabel}
                            <span>{dateLabel}</span>
                        {/if}
                        {#if dateLabel && sizeLabel}
                            <span class="sep" aria-hidden="true">·</span>
                        {/if}
                        {#if sizeLabel}
                            <span class="size">{sizeLabel}</span>
                        {/if}
                    </div>
                </button>
            {/each}
        </div>
    </div>
{/if}

<style>
    .recent-panel {
        width: min(680px, 100%);
        margin-top: 18px;
        padding: 14px 16px;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        background: #f8fafc;
        text-align: left;
    }
    .recent-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;
        margin-bottom: 10px;
    }
    .recent-title-wrap {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 6px 10px;
    }
    .recent-head h3 {
        margin: 0;
        font-size: 14.5px;
        font-weight: 700;
        color: #0f172a;
    }
    .recent-sub {
        font-size: 12px;
        color: #64748b;
    }
    .recent-actions {
        display: flex;
        align-items: center;
        gap: 10px;
    }
    .btn-link {
        background: none;
        border: none;
        padding: 2px 4px;
        font-size: 12.5px;
        font-weight: 600;
        color: #207770;
        cursor: pointer;
    }
    .btn-link:hover:not(:disabled) {
        text-decoration: underline;
    }
    .btn-link:disabled {
        opacity: 0.55;
        cursor: default;
    }
    .recent-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
    }
    @media (max-width: 560px) {
        .recent-grid {
            grid-template-columns: 1fr;
        }
    }
    .recent-card {
        display: flex;
        flex-direction: column;
        gap: 4px;
        text-align: left;
        padding: 10px 12px;
        border: 1px solid #e2e8f0;
        border-radius: 9px;
        background: #ffffff;
        cursor: pointer;
        transition: border-color 0.12s, background 0.12s, box-shadow 0.12s;
    }
    .recent-card:hover {
        border-color: #207770;
        background: #f0fdfa;
        box-shadow: 0 2px 6px rgba(32, 119, 112, 0.08);
    }
    .recent-card.fresh {
        border-color: #5eead4;
        background: #f0fdfa;
    }
    .card-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-width: 0;
    }
    .card-name {
        font-size: 13.5px;
        font-weight: 600;
        color: #0f172a;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
    }
    .fresh-badge {
        flex-shrink: 0;
        padding: 1px 7px;
        border-radius: 999px;
        background: #207770;
        color: #ffffff;
        font-size: 10.5px;
        font-weight: 700;
    }
    .card-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        color: #64748b;
    }
    .sep {
        color: #cbd5e1;
    }
    .size {
        font-variant-numeric: tabular-nums;
        color: #475569;
    }
</style>
