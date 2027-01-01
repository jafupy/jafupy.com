<script lang="ts">
  import { Command, Dialog } from "bits-ui";
  import { FileTextIcon, FolderIcon, GlobeIcon, HistoryIcon, LinkIcon, SearchIcon, XIcon } from "lucide-svelte";
  import { searchIndex, tokenize, type SearchIndex } from "./search";
  import { destinationKey, maxQueryLength, searchPages, type SearchResult } from "./search-results";

  interface SearchHistoryEntry {
    query: string;
    resultId?: string;
  }

  const historyKey = "jafupy:search-history";
  const historyLimit = 20;
  const itemClass = "group flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-inherit no-underline aria-selected:bg-neutral-100 pointer-coarse:min-h-12 dark:aria-selected:bg-neutral-800 forced-colors:aria-selected:outline";
  const titleClass = "block truncate decoration-link decoration-[1.5px] underline-offset-2 group-aria-selected:underline";
  const headingClass = "px-2.5 pt-2 pb-1 text-xs font-medium text-neutral-500 dark:text-neutral-400";
  const resultIcons = { Page: GlobeIcon, Post: FileTextIcon, Project: FolderIcon, Link: LinkIcon };
  const categories = ["Pages", "Yap", "Games", "Links"] as const;

  let open = $state(false);
  let query = $state("");
  let response = $state<{ query: string; results?: SearchResult[] }>();
  let input = $state<HTMLInputElement | null>(null);
  let panel = $state<HTMLDivElement | null>(null);
  let backdrop = $state<HTMLDivElement | null>(null);
  let history = $state<SearchHistoryEntry[]>([]);
  let browseResults = $state<SearchResult[]>();
  let browseFailed = $state(false);
  let opener: HTMLElement | null = null;
  let indexPromise: Promise<SearchIndex> | undefined;
  const hasQuery = $derived(query.trim().length > 0);
  const currentResponse = $derived(response?.query === query ? response : undefined);
  const recentSearches = $derived(history.slice(0, 3));
  const browseGroups = $derived(categories.map((label) => ({
    label,
    items: (browseResults ?? searchPages).filter((result) => categoryFor(result) === label),
  })));
  const results = $derived.by(() => {
    if (!currentResponse?.results) return [];

    const selectedIds = new Set(history.map(({ resultId }) => resultId));
    return currentResponse.results
      .map((result, index) => ({ result, rank: index - (selectedIds.has(result.id) ? 2 : 0) }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ result }) => result);
  });

  function categoryFor(result: SearchResult): typeof categories[number] | undefined {
    if (result.kind === "Post") return "Yap";
    if (result.kind === "Link") return "Links";
    if (result.kind === "Page") return result.href.startsWith("/tty/") ? "Games" : "Pages";
  }

  function loadHistory() {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(historyKey) ?? "[]");
      if (!Array.isArray(stored)) return;
      history = stored
        .filter((entry): entry is SearchHistoryEntry =>
          entry !== null && typeof entry === "object" &&
          typeof entry.query === "string" && entry.query.trim().length > 0 &&
          entry.query.length <= maxQueryLength &&
          (entry.resultId === undefined || typeof entry.resultId === "string"),
        )
        .slice(0, historyLimit);
    } catch {
      // Search still works when storage is unavailable.
    }
  }

  $effect(() => {
    loadHistory();
  });

  $effect(() => {
    const viewport = window.visualViewport;
    const dialog = panel;
    const overlay = backdrop;
    if (!open || !viewport || !dialog || !overlay) return;

    // Position the drawer above the on-screen keyboard.
    const updateDrawerViewport = () => {
      const bottom = Math.max(0, document.documentElement.clientHeight - viewport.height - viewport.offsetTop);
      dialog.style.setProperty("--cmdk-viewport-bottom", `${bottom}px`);
      dialog.style.setProperty("--cmdk-viewport-height", `${viewport.height}px`);
      // Keep the page from showing through translucent browser controls below the drawer.
      overlay.style.setProperty("--cmdk-viewport-bottom", `${bottom}px`);
    };

    updateDrawerViewport();
    viewport.addEventListener("resize", updateDrawerViewport);
    viewport.addEventListener("scroll", updateDrawerViewport);
    return () => {
      viewport.removeEventListener("resize", updateDrawerViewport);
      viewport.removeEventListener("scroll", updateDrawerViewport);
    };
  });

  function loadIndex() {
    indexPromise ??= fetch("/api/search-index.json").then(async (response) => {
      if (!response.ok) throw new Error("Search index request failed.");
      return response.json();
    }).catch((error) => {
      indexPromise = undefined;
      throw error;
    });
    return indexPromise;
  }

  function restoreFocusTarget() {
    if (
      opener?.isConnected &&
      opener !== document.body &&
      opener !== document.documentElement
    ) {
      return opener;
    }
    return document.getElementById("search-button");
  }

  function browseIndex(index: SearchIndex) {
    const destinations = new Set<string>();
    return index.documents.filter(({ kind, href }) => {
      if (kind === "Project") return false;
      const destination = `${kind}:${destinationKey(href)}`;
      if (destinations.has(destination)) return false;
      destinations.add(destination);
      return true;
    });
  }

  async function fetchResults(query: string, signal: AbortSignal): Promise<SearchResult[]> {
    const index = await loadIndex();
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const trimmed = query.slice(0, maxQueryLength);
    const words = tokenize(trimmed);
    if (!trimmed) return browseIndex(index);
    if (!words.length) return [];
    return searchIndex(index, words, /[\p{L}\p{N}\p{M}]$/u.test(trimmed));
  }

  $effect(() => {
    if (!open || browseResults) return;

    const controller = new AbortController();
    browseFailed = false;
    fetchResults("", controller.signal).then((items) => {
      if (!controller.signal.aborted) browseResults = items;
    }).catch(() => {
      if (!controller.signal.aborted) browseFailed = true;
    });
    return () => controller.abort();
  });

  $effect(() => {
    const requestedQuery = query;
    if (!open || !requestedQuery.trim()) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const results = await fetchResults(requestedQuery, controller.signal);
        if (!controller.signal.aborted) response = { query: requestedQuery, results };
      } catch {
        if (!controller.signal.aborted) response = { query: requestedQuery };
      }
    }, 160);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  function setOpen(next: boolean, resultId?: string) {
    open = next;
    if (!next) {
      const searched = query.trim();
      if (searched && currentResponse?.results) {
        const normalized = searched.toLowerCase();
        const previous = history.find((entry) => entry.query.toLowerCase() === normalized);
        history = [
          { query: searched, resultId: resultId ?? previous?.resultId },
          ...history.filter((entry) => entry.query.toLowerCase() !== normalized),
        ].slice(0, historyLimit);
        try {
          localStorage.setItem(historyKey, JSON.stringify(history));
        } catch {
          // Keep this search in memory when storage is unavailable.
        }
      }
      query = "";
      response = undefined;
      queueMicrotask(() => {
        restoreFocusTarget()?.focus();
      });
    }
  }

  export function openSearch(toggle = false) {
    if (!open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setOpen(toggle ? !open : true);
  }
</script>

<svelte:window
  onstorage={(event) => {
    if (event.storageArea === localStorage && (event.key === historyKey || event.key === null)) loadHistory();
  }}
/>

<Dialog.Root bind:open={() => open, setOpen}>
  <Dialog.Portal>
    <Dialog.Overlay
      bind:ref={backdrop}
      class="fixed inset-0 z-60 bg-black/25 max-sm:after:pointer-events-none max-sm:after:absolute max-sm:after:inset-x-0 max-sm:after:bottom-0 max-sm:after:h-[var(--cmdk-viewport-bottom,0px)] max-sm:after:bg-page dark:bg-black/55"
    />
    <Dialog.Content
      bind:ref={panel}
      class="fixed inset-x-0 bottom-[var(--cmdk-viewport-bottom,0px)] z-61 mx-auto flex max-h-[calc(var(--cmdk-viewport-height,100dvh)*0.85)] flex-col overflow-hidden rounded-t-2xl border-t border-neutral-200 bg-page pb-[env(safe-area-inset-bottom)] shadow-xl shadow-black/15 sm:inset-x-4 sm:top-[min(18dvh,9rem)] sm:bottom-auto sm:max-h-none sm:max-w-[65ch] sm:rounded-xl sm:border sm:pb-0 dark:border-neutral-800 dark:shadow-black/30"
      onOpenAutoFocus={(event) => {
        if (!input) return;
        event.preventDefault();
        input.focus({ preventScroll: true });
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        restoreFocusTarget()?.focus();
      }}
    >
      <Dialog.Title class="sr-only">Search jafupy.com</Dialog.Title>
      <Dialog.Description class="sr-only">Search pages, posts, projects, and links.</Dialog.Description>
      <Command.Root class="flex min-h-0 flex-col" label="Search" shouldFilter={false} vimBindings={false} loop>
        <div class="flex shrink-0 items-center gap-3 border-b border-neutral-200 px-3.5 dark:border-neutral-800">
          <SearchIcon class="size-4 shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
          <Command.Input
            bind:ref={input}
            bind:value={query}
            class="min-w-0 flex-1 bg-transparent py-3.5 outline-none placeholder:text-neutral-500 pointer-coarse:text-[16px] dark:placeholder:text-neutral-400"
            placeholder="Search…"
            maxlength={maxQueryLength}
          />
          <Dialog.Close
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded text-neutral-500 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-link pointer-coarse:size-10 dark:text-neutral-400 dark:hover:bg-neutral-800"
            aria-label="Close search"
            onkeydown={(event) => {
              // Command.Root also handles Enter, even when the button has handled it.
              if (event.key === "Enter") event.stopPropagation();
            }}
          >
            <XIcon class="size-4" aria-hidden="true" />
          </Dialog.Close>
        </div>
        <Command.List
          class="min-h-0 overflow-y-auto overscroll-contain scrollbar-thin sm:max-h-[min(55dvh,21rem)]"
          aria-label="Search results"
        >
          <Command.Viewport class="has-[[role=option]]:p-1.5">
            {#each hasQuery ? [] : recentSearches as entry (entry.query)}
              <Command.Item
                class={itemClass}
                value={`history:${entry.query}`}
                aria-label={`Search again for ${entry.query}`}
                onSelect={() => {
                  query = entry.query;
                  input?.focus();
                }}
              >
                <span class="flex min-w-0 flex-1 items-baseline gap-2.5">
                  <HistoryIcon class="size-4 shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
                  <span class={titleClass}>{entry.query}</span>
                </span>
              </Command.Item>
            {/each}
            {#if hasQuery}
              {#each results as result (result.id)}
                {@render resultItem(result)}
              {/each}
            {:else}
              {#each browseGroups as { label, items } (label)}
                {#if items.length}
                  <Command.Group value={label}>
                    <Command.GroupHeading class={headingClass}>{label}</Command.GroupHeading>
                    <Command.GroupItems>
                      {#each items as result (result.id)}
                        {@render resultItem(result)}
                      {/each}
                    </Command.GroupItems>
                  </Command.Group>
                {/if}
              {/each}
            {/if}
          </Command.Viewport>
        </Command.List>
        {#if !hasQuery && browseFailed}
          <p class="px-3.5 py-4 text-sm text-neutral-600 dark:text-neutral-400" role="status">
            Full index unavailable.
          </p>
        {:else if hasQuery && !results.length}
          <p class="px-3.5 py-4 text-sm text-neutral-600 dark:text-neutral-400" role="status">
            {#if !currentResponse}Searching…
            {:else if !currentResponse.results}Search is unavailable.
            {:else}No results found.
            {/if}
          </p>
        {/if}
      </Command.Root>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

{#snippet resultItem(result: SearchResult)}
  {@const Icon = resultIcons[result.kind]}
  {@const description = result.kind === "Link" ? result.href : result.kind === "Post" ? result.description : undefined}
  <Command.LinkItem
    class={[itemClass, description && "py-2"]}
    href={result.href}
    value={result.id}
    title={hasQuery && result.kind !== "Post" ? result.description : undefined}
    onSelect={() => setOpen(false, result.id)}
  >
    <span class="flex min-w-0 flex-1 items-baseline gap-2.5">
      <Icon class="size-4 shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
      <span class="min-w-0 flex-1">
        <span class={[titleClass, description && "font-serif text-lg"]}>{result.title}</span>
        {#if description}
          <span class="line-clamp-2 wrap-anywhere text-xs text-neutral-600 dark:text-neutral-400">{description}</span>
        {/if}
      </span>
    </span>
  </Command.LinkItem>
{/snippet}
