<script lang="ts">
    import { createEventDispatcher, onMount, tick } from 'svelte';
    import type { UploadedFile } from '$lib/types/UploadedFile';

    export let files: UploadedFile[] = [];
    export let filter: string = '';
    export let variant: 'card' | 'drawer' = 'card';
    export let placeholder: string = 'Søk i tidligere STL-filer …';
    export let loading: boolean = false;

    const dispatch = createEventDispatcher<{
        select: { name: string };
        close: void;
    }>();

    const listId = `prev-stl-list-${Math.random().toString(36).slice(2, 8)}`;

    let searchInput: HTMLInputElement | null = null;
    let itemEls: Array<HTMLButtonElement | null> = [];
    let activeIndex = 0;
    let lastFilter = filter;

    $: query = filter.trim().toLowerCase();
    $: filteredFiles = query
        ? files.filter((f) => f.name.toLowerCase().includes(query))
        : files;

    $: if (filter !== lastFilter) {
        lastFilter = filter;
        activeIndex = filteredFiles.length > 0 ? 0 : -1;
    }

    $: if (filteredFiles.length === 0) {
        activeIndex = -1;
    } else if (activeIndex < 0) {
        activeIndex = 0;
    } else if (activeIndex >= filteredFiles.length) {
        activeIndex = filteredFiles.length - 1;
    }

    $: activeOptionId =
        activeIndex >= 0 && activeIndex < filteredFiles.length
            ? `${listId}-opt-${activeIndex}`
            : undefined;

    onMount(async () => {
        await tick();
        searchInput?.focus();
    });

    async function scrollActiveIntoView() {
        await tick();
        const el = itemEls[activeIndex];
        el?.scrollIntoView({ block: 'nearest' });
    }

    function choose(name: string) {
        dispatch('select', { name });
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === 'ArrowDown') {
            if (filteredFiles.length === 0) return;
            e.preventDefault();
            activeIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % filteredFiles.length;
            scrollActiveIntoView();
        } else if (e.key === 'ArrowUp') {
            if (filteredFiles.length === 0) return;
            e.preventDefault();
            activeIndex = activeIndex <= 0 ? filteredFiles.length - 1 : activeIndex - 1;
            scrollActiveIntoView();
        } else if (e.key === 'Enter') {
            if (activeIndex >= 0 && activeIndex < filteredFiles.length) {
                e.preventDefault();
                choose(filteredFiles[activeIndex].name);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            dispatch('close');
        }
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

    function formatDate(file: UploadedFile): string {
        if (typeof file.mtimeMs === 'number' && Number.isFinite(file.mtimeMs) && file.mtimeMs > 0) {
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

    function highlightParts(name: string, q: string): Array<{ text: string; match: boolean }> {
        if (!q) return [{ text: name, match: false }];
        const lower = name.toLowerCase();
        const idx = lower.indexOf(q);
        if (idx === -1) return [{ text: name, match: false }];
        const parts: Array<{ text: string; match: boolean }> = [];
        if (idx > 0) parts.push({ text: name.slice(0, idx), match: false });
        parts.push({ text: name.slice(idx, idx + q.length), match: true });
        if (idx + q.length < name.length) {
            parts.push({ text: name.slice(idx + q.length), match: false });
        }
        return parts;
    }
</script>

<div class={variant === 'card' ? 'previous-picker' : 'previous-drawer'}>
    <input
        bind:this={searchInput}
        type="text"
        bind:value={filter}
        {placeholder}
        class="search-input"
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-activedescendant={activeOptionId}
        on:keydown={handleKeydown}
    />

    <div id={listId} class="previous-list" role="listbox" aria-label="Tidligere opplastede STL-filer">
        {#if loading && files.length === 0}
            <div class="prev-empty">Laster tidligere filer …</div>
        {:else}
            {#each filteredFiles as f, idx (f.name)}
                {@const dateLabel = formatDate(f)}
                {@const sizeLabel = formatFileSize(f.sizeBytes)}
                <button
                    bind:this={itemEls[idx]}
                    id={`${listId}-opt-${idx}`}
                    type="button"
                    role="option"
                    tabindex="-1"
                    aria-selected={idx === activeIndex}
                    class="prev-item"
                    class:active={idx === activeIndex}
                    title={f.createdDate ? `${f.name} — Lastet opp ${f.createdDate}` : f.name}
                    on:mouseenter={() => (activeIndex = idx)}
                    on:click={() => choose(f.name)}
                >
                    <span class="prev-name">
                        {#each highlightParts(f.name, query) as part}
                            {#if part.match}
                                <mark class="prev-match">{part.text}</mark>
                            {:else}
                                {part.text}
                            {/if}
                        {/each}
                    </span>
                    {#if dateLabel || sizeLabel}
                        <span class="prev-meta">
                            {#if dateLabel}
                                <span class="prev-date">{dateLabel}</span>
                            {/if}
                            {#if dateLabel && sizeLabel}
                                <span class="prev-sep" aria-hidden="true">·</span>
                            {/if}
                            {#if sizeLabel}
                                <span class="prev-size">{sizeLabel}</span>
                            {/if}
                        </span>
                    {/if}
                </button>
            {:else}
                <div class="prev-empty">Ingen filer funnet.</div>
            {/each}
        {/if}
    </div>

    <div class="prev-footer">
        <span class="prev-count">
            {#if query}
                {filteredFiles.length} av {files.length} {files.length === 1 ? 'fil' : 'filer'}
            {:else}
                {files.length} {files.length === 1 ? 'fil' : 'filer'}
            {/if}
        </span>
        <span class="prev-keys">
            <kbd>↑</kbd><kbd>↓</kbd> naviger · <kbd>Enter</kbd> velg · <kbd>Esc</kbd> lukk
        </span>
    </div>
</div>

<style>
    .previous-picker {
        width: min(560px, 100%);
        margin-top: 12px;
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        padding: 10px;
        background: #f8fafc;
        text-align: left;
    }
    .previous-drawer {
        padding: 10px 12px;
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
    }
    .search-input {
        width: 100%;
        box-sizing: border-box;
        padding: 8px 11px;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        font-size: 13.5px;
        margin-bottom: 8px;
        background: #ffffff;
        color: #0f172a;
    }
    .search-input:focus {
        outline: 2px solid rgba(32, 119, 112, 0.25);
        border-color: #207770;
    }
    .previous-list {
        max-height: 240px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .prev-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        width: 100%;
        text-align: left;
        padding: 8px 10px;
        border: 1px solid transparent;
        border-radius: 6px;
        background: #ffffff;
        color: #0f172a;
        font-size: 13px;
        cursor: pointer;
        transition: border-color 0.1s, background 0.1s;
    }
    .prev-item:hover,
    .prev-item.active {
        border-color: #207770;
        background: #f0fdfa;
    }
    .prev-item.active {
        box-shadow: inset 3px 0 0 #207770;
    }
    .prev-name {
        font-weight: 600;
        color: #0f172a;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1;
    }
    .prev-item.active .prev-name {
        color: #115e59;
    }
    .prev-match {
        background: #ccfbf1;
        color: #115e59;
        border-radius: 2px;
        padding: 0 1px;
    }
    .prev-meta {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        font-size: 12px;
        color: #64748b;
        white-space: nowrap;
    }
    .prev-size {
        font-variant-numeric: tabular-nums;
        color: #475569;
        font-weight: 500;
    }
    .prev-sep {
        color: #cbd5e1;
    }
    .prev-empty {
        padding: 12px 10px;
        font-size: 13px;
        color: #64748b;
        text-align: center;
    }
    .prev-footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px 12px;
        margin-top: 8px;
        padding-top: 6px;
        border-top: 1px solid #e2e8f0;
        font-size: 11.5px;
        color: #64748b;
    }
    .prev-keys {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }
    .prev-keys kbd {
        display: inline-block;
        padding: 1px 5px;
        font-size: 10.5px;
        font-family: inherit;
        font-weight: 600;
        color: #334155;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        box-shadow: 0 1px 0 #cbd5e1;
    }
    @media (max-width: 520px) {
        .prev-item {
            flex-direction: column;
            align-items: flex-start;
            gap: 2px;
        }
        .prev-name {
            width: 100%;
        }
    }
</style>
