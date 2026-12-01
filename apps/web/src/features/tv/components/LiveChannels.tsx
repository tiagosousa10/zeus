import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI, tvKeys } from "../services/data";
import type { CategoryView, TVChannel } from "../models/types";
import type { LiveLayout } from "../models/live-layout";
import { ChannelCard, EmptyState, Skeleton } from "./ui";
import { toggleFavorite, toggleHiddenItem } from "../models/helpers";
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
export function LiveChannels({
  category,
  layout,
  selected,
  onSelect,
}: {
  category: CategoryView;
  layout: LiveLayout;
  /** Workspace: the first click selects (preview), the second plays. */
  selected?: string;
  onSelect?: (channel: TVChannel) => void;
}) {
  const tv = useTV();
  const [page, setPage] = useState(0),
    [filter, setFilter] = useState("Todos"),
    [hidden, setHidden] = useState<TVChannel | null>(null);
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
  const query = useQuery({
    queryKey: tvKeys.page(
      tv.listId,
      "live",
      category.id,
      page,
      tv.visibility + "|" + filter + "|" + sort,
    ),
    queryFn: ({ signal }) =>
      tvAPI.page<TVChannel>(tv.listId, "live", category.id, page, signal, {
        sort,
        favorites: filter === "Favoritos",
        tag: filter !== "Todos" && filter !== "Favoritos" ? filter : undefined,
      }),
    retry: false,
  });
  const epg = useQuery({
    queryKey: ["tv", tv.listId, "now", category.id, tv.visibility],
    queryFn: ({ signal }) => tvAPI.now(tv.listId, category.id, signal),
    retry: false,
    refetchInterval: 60000,
  });
  const items = query.data?.items || [],
    tags = query.data?.tags || [...new Set(items.flatMap((c) => c.tags))];
  return (
    <>
      {layout === "workspace" && (
        <div className="tv-workspace-category">
          <div>
            <span className="tv-eyebrow">AGORA EM DIRETO</span>
            <h2>{category.name}</h2>
          </div>
          <span>{query.data?.total ?? category.count} canais</span>
        </div>
      )}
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
              setPage(0);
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
              setPage(0);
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
        />
      ) : items.length ? (
        <div
          className={"tv-grid" + (layout === "cards" ? "" : " tv-grid--list")}
          data-tv-arrow-grid
          onKeyDown={(e) => {
            if (
              !["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(
                e.key,
              )
            )
              return;
            const buttons = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                ".tv-channel-main",
              ),
            );
            const current = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            if (current < 0) return;
            e.preventDefault();
            const columns = getComputedStyle(
              e.currentTarget,
            ).gridTemplateColumns.split(" ").length;
            buttons[
              Math.max(
                0,
                Math.min(
                  buttons.length - 1,
                  current +
                    ({
                      ArrowRight: 1,
                      ArrowLeft: -1,
                      ArrowDown: columns,
                      ArrowUp: -columns,
                    }[e.key] || 0),
                ),
              )
            ]?.focus();
          }}
        >
          {items.map((channel, index) => {
            const target = {
              section: "live" as const,
              id: channel.id,
              title: channel.name,
              categoryId: channel.categoryId,
            };
            return (
              <ChannelCard
                key={channel.id}
                channel={channel}
                number={channel.number ?? page * 48 + index + 1}
                layout={layout === "cards" ? "card" : "row"}
                {...epg.data?.[channel.id]}
                favorite={tv.prefs.favorites.live.includes(channel.id)}
                selected={selected === channel.id}
                onPlay={() =>
                  onSelect && selected !== channel.id
                    ? onSelect(channel)
                    : tv.play(target)
                }
                onOpen={onSelect ? () => tv.play(target) : undefined}
                onFavorite={() =>
                  void tv
                    .updatePrefs((p) => toggleFavorite(p, "live", channel.id))
                    .catch(() => {})
                }
                onHide={() => hide(channel)}
              />
            );
          })}
        </div>
      ) : (
        <EmptyState title="Sem canais neste filtro" />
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
      <div className="tv-pagination">
        <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
          ← Anterior
        </button>
        <span>
          Página {page + 1} de{" "}
          {Math.max(1, Math.ceil((query.data?.total || 0) / 48))}
        </span>
        <button
          disabled={!query.data || (page + 1) * 48 >= query.data.total}
          onClick={() => setPage((p) => p + 1)}
        >
          Seguinte →
        </button>
      </div>
    </>
  );
}
