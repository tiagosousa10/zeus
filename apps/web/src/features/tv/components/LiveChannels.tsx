import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI, tvKeys } from "../services/data";
import type { CategoryView, Page, TVChannel } from "../models/types";
import { ChannelCard, EmptyState, Skeleton, hasOpenModal } from "./ui";
import { toggleFavorite, toggleHiddenItem } from "../models/helpers";
import {
  PAGE_SIZE,
  pagesForRows,
  rowForNumber,
  visibleRows,
} from "../models/live-list";
import { isTyping } from "../../../shared/navigation/spatial";
import {
  LIVE_SORTS,
  type LiveSort,
} from "../../../../../../packages/contracts/tv-preferences";
const SORT_NAMES: Record<LiveSort, string> = {
  default: "Padrão da lista",
  name: "Nome",
  number: "Número",
  recent: "Vistos recentemente",
  popular: "Mais vistos",
};
const STEPS: Record<string, number> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};
export function LiveChannels({
  category,
  selected,
  onSelect,
}: {
  category: CategoryView;
  /** Workspace: the first click selects (preview), the second plays. */
  selected?: string;
  onSelect?: (channel: TVChannel) => void;
}) {
  const tv = useTV();
  const client = useQueryClient();
  const [filter, setFilter] = useState("Todos"),
    [hidden, setHidden] = useState<TVChannel | null>(null),
    [digits, setDigits] = useState("");
  const sort = tv.prefs.liveSort ?? "default";
  useEffect(() => {
    if (!hidden) return;
    const timer = setTimeout(() => setHidden(null), 6000);
    return () => clearTimeout(timer);
  }, [hidden]);
  const hide = (channel: TVChannel) =>
    void tv
      .updatePrefs((p) => toggleHiddenItem(p, "live", channel.id))
      .then(() => setHidden(channel))
      .catch(() => {});
  const favorite = (channel: TVChannel) =>
    void tv
      .updatePrefs((p) => toggleFavorite(p, "live", channel.id))
      .catch(() => {});
  const filters = tv.visibility + "|" + filter + "|" + sort;
  const pageQuery = (page: number) => ({
    queryKey: tvKeys.page(tv.listId, "live", category.id, page, filters),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      tvAPI.page<TVChannel>(tv.listId, "live", category.id, page, signal, {
        sort,
        favorites: filter === "Favoritos",
        tag: filter !== "Todos" && filter !== "Favoritos" ? filter : undefined,
      }),
    retry: false,
  });
  const query = useQuery(pageQuery(0));
  const epg = useQuery({
    queryKey: ["tv", tv.listId, "now", category.id, tv.visibility],
    queryFn: ({ signal }) => tvAPI.now(tv.listId, category.id, signal),
    retry: false,
    refetchInterval: 60000,
  });
  const total = query.data?.total ?? 0;

  const scroller = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 600, row: 84 });
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const row =
      parseFloat(getComputedStyle(el).getPropertyValue("--tv-row")) || 84;
    setViewport({ top: el.scrollTop, height: el.clientHeight, row });
  }, []);
  const hasRows = total > 0;
  useLayoutEffect(() => {
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [measure, hasRows]);
  const range = visibleRows(viewport.top, viewport.height, viewport.row, total);
  // Fast scrolling fetches only the pages it settles on.
  const [wanted, setWanted] = useState<number[]>([]);
  useEffect(() => {
    const timer = setTimeout(
      () => setWanted(pagesForRows(range.start, range.end).filter((p) => p)),
      150,
    );
    return () => clearTimeout(timer);
  }, [range.start, range.end]);
  useQueries({ queries: wanted.map(pageQuery) });
  const pageData = (page: number) =>
    page === 0
      ? query.data
      : client.getQueryData<Page<TVChannel>>(pageQuery(page).queryKey);
  const channelAt = (row: number) =>
    pageData(Math.floor(row / PAGE_SIZE))?.items[row % PAGE_SIZE];
  const loadedChannel = (id: string) => {
    for (let page = 0; page * PAGE_SIZE < total; page++) {
      const channel = pageData(page)?.items.find((c) => c.id === id);
      if (channel) return channel;
    }
  };
  const tags = query.data?.tags || [
    ...new Set((query.data?.items ?? []).flatMap((c) => c.tags)),
  ];
  const target = (channel: TVChannel) => ({
    section: "live" as const,
    id: channel.id,
    title: channel.name,
    categoryId: channel.categoryId,
  });

  // Keys only move focus, so browsing opens no stream; a row still loading gets it once it renders.
  const pendingFocus = useRef<number | null>(null);
  useEffect(() => {
    const row = pendingFocus.current;
    if (row === null) return;
    const button = scroller.current?.querySelector<HTMLButtonElement>(
      `[data-row="${row}"] .tv-channel-main`,
    );
    if (!button) return;
    pendingFocus.current = null;
    button.focus({ preventScroll: true });
  });
  const goTo = (row: number) => {
    const el = scroller.current;
    if (!el || !total) return;
    row = Math.max(0, Math.min(total - 1, row));
    const top = row * viewport.row,
      bottom = top + viewport.row;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight)
      el.scrollTop = bottom - el.clientHeight;
    pendingFocus.current = row;
    measure();
  };
  const rowOf = (el: Element | null) =>
    Number(el?.closest<HTMLElement>("[data-row]")?.dataset.row ?? -1);

  // Typed digits wait 1.5 s for more, as in the player.
  useEffect(() => {
    if (!digits) return;
    const timer = setTimeout(() => {
      setDigits("");
      const loaded = new Map<number, TVChannel>();
      for (let page = 0; page * PAGE_SIZE < total; page++)
        pageData(page)?.items.forEach((c, i) =>
          loaded.set(page * PAGE_SIZE + i, c),
        );
      const row = rowForNumber(Number(digits), loaded, total);
      if (row >= 0) goTo(row);
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits]);

  // Captured on window so a preview playing beside the list does not take these keys too.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || hasOpenModal()) return;
    if (tv.target && !tv.target.inline) return;
    // The multi-screen view owns the digits (they pick a screen).
    if (document.querySelector(".tv-multi")) return;
    const active = document.activeElement;
    if (isTyping(active) || active?.closest(".zp")) return;
    const inList = !!active && !!scroller.current?.contains(active);
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const pageRows = Math.max(1, Math.floor(viewport.height / viewport.row));
    if (inList) {
      const row = rowOf(active);
      const step =
        STEPS[e.key] ??
        (e.key === "PageDown"
          ? pageRows
          : e.key === "PageUp"
            ? -pageRows
            : undefined);
      if (step !== undefined) {
        handled();
        return goTo(row + step);
      }
      if (e.key === "Home" || e.key === "End") {
        handled();
        return goTo(e.key === "Home" ? 0 : total - 1);
      }
      if (e.key === "Enter" && active?.matches(".tv-channel-main")) {
        const channel = channelAt(row);
        if (!channel) return;
        handled();
        return tv.play(target(channel));
      }
    }
    if (e.key === "f" || e.key === "F") {
      const channel = inList
        ? channelAt(rowOf(active))
        : selected
          ? loadedChannel(selected)
          : undefined;
      if (!channel) return;
      handled();
      return favorite(channel);
    }
    if (/^[0-9]$/.test(e.key) && total) {
      handled();
      setDigits((old) => (old + e.key).slice(-4));
    }
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => onKey.current(e);
    addEventListener("keydown", keys, true);
    return () => removeEventListener("keydown", keys, true);
  }, []);

  const rows = [];
  for (let row = range.start; row < range.end; row++) {
    const channel = channelAt(row);
    const top = row * viewport.row;
    rows.push(
      channel ? (
        <div
          key={channel.id}
          className="tv-channel-slot"
          role="listitem"
          aria-posinset={row + 1}
          aria-setsize={total}
          data-row={row}
          style={{ top }}
        >
          <ChannelCard
            channel={channel}
            number={channel.number ?? row + 1}
            {...epg.data?.[channel.id]}
            favorite={tv.prefs.favorites.live.includes(channel.id)}
            selected={selected === channel.id}
            onPlay={() =>
              onSelect && selected !== channel.id
                ? onSelect(channel)
                : tv.play(target(channel))
            }
            onOpen={onSelect ? () => tv.play(target(channel)) : undefined}
            onFavorite={() => favorite(channel)}
            onHide={() => hide(channel)}
          />
        </div>
      ) : (
        <div
          key={`row:${row}`}
          className="tv-channel-slot tv-channel-slot--loading"
          data-row={row}
          style={{ top }}
          aria-hidden="true"
        />
      ),
    );
  }
  return (
    <>
      <div className="tv-workspace-category">
        <h2>{category.name}</h2>
        <span>
          {(query.data?.total ?? category.count).toLocaleString("pt-PT")}{" "}
          {(query.data?.total ?? category.count) === 1 ? "canal" : "canais"}
        </span>
      </div>
      <div className="tv-toolbar">
        <button onClick={() => tv.openSearch(true)}>
          ⌕ Procurar em {category.name}
        </button>
        {["Todos", "Favoritos", ...tags].map((tag) => (
          <button
            key={tag}
            aria-pressed={filter === tag}
            onClick={() => {
              setFilter(tag);
              scroller.current?.scrollTo({ top: 0 });
            }}
          >
            {tag === "Favoritos" ? "★ " : ""}
            {tag}
          </button>
        ))}
        <label className="tv-sort">
          <span>Ordenar</span>
          <select
            aria-label="Ordenar canais"
            value={sort}
            onChange={(e) => {
              const next = e.target.value as LiveSort;
              scroller.current?.scrollTo({ top: 0 });
              void tv
                .updatePrefs((p) => ({ ...p, liveSort: next }))
                .catch(() => {});
            }}
          >
            {LIVE_SORTS.map((value) => (
              <option key={value} value={value}>
                {SORT_NAMES[value]}
              </option>
            ))}
          </select>
        </label>
        <button onClick={tv.openFolders}>⚙ Pastas</button>
      </div>
      {query.isPending ? (
        <Skeleton />
      ) : query.error ? (
        <EmptyState
          title="Não foi possível carregar os canais"
          action={
            <button onClick={() => void query.refetch()}>Tentar de novo</button>
          }
        >
          {query.error.message}
        </EmptyState>
      ) : total ? (
        <div
          ref={scroller}
          className="tv-channel-list"
          role="list"
          aria-label={`Canais de ${category.name}`}
          onScroll={measure}
        >
          <div
            className="tv-channel-list-track"
            style={{ height: total * viewport.row }}
          >
            {rows}
          </div>
        </div>
      ) : (
        <EmptyState title="Sem canais neste filtro" />
      )}
      {digits && (
        <div className="tv-digits" role="status">
          Canal {digits}
        </div>
      )}
      {epg.error && (
        <p role="alert">
          Não foi possível carregar o guia.{" "}
          <button onClick={() => void epg.refetch()}>Tentar de novo</button>
        </p>
      )}
      {hidden && (
        <div className="tv-toast" role="status">
          {hidden.name} escondido. Repõe em Gerir pastas → Canais escondidos.
          <button
            onClick={() => {
              const channel = hidden;
              setHidden(null);
              void tv
                .updatePrefs((p) => ({
                  ...p,
                  hiddenItems: {
                    ...p.hiddenItems,
                    live: p.hiddenItems.live.filter((id) => id !== channel.id),
                  },
                }))
                .catch(() => {});
            }}
          >
            Anular
          </button>
        </div>
      )}
    </>
  );
}
