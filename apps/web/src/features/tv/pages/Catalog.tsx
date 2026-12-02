import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI, tvKeys } from "../services/data";
import { EmptyState, Poster, Skeleton } from "../components/ui";
import {
  continueItems,
  isWatched,
  openWithTransition,
  resumePosition,
} from "../models/catalog-helpers";
import {
  DEFAULT_DISCOVER_ROWS,
  DISCOVER_ROWS,
  type DiscoverRow,
  type VodSort,
} from "../../../../../../packages/contracts/tv-preferences";
import type {
  CategoryView,
  DiscoverHero,
  HistoryEntry,
  TVMovie,
  TVSeries,
} from "../models/types";

type Item = TVMovie | TVSeries;
type VodSection = "movie" | "series";
const PAGE_SIZE = 48;
const HERO_INTERVAL = 9000;
const ROW_LABELS: Record<DiscoverRow, string> = {
  hero: "Destaque",
  continue: "Continuar a ver",
  trending: "Tendências (TMDB)",
  recent: "Adicionados recentemente",
  genres: "Géneros",
  folders: "Pastas",
};
const SORT_LABELS: Record<VodSort, string> = {
  default: "Ordem da lista",
  name: "Nome",
  added: "Adicionados recentemente",
  rating: "Rating",
  year: "Ano",
  recent: "Vistos recentemente",
};

export default function Catalog() {
  const tv = useTV();
  return tv.section === "live" ? null : (
    <CatalogView
      key={`${tv.listId}:${tv.section}:${tv.categoryId}:${tv.view.history}:${tv.visibility}`}
      section={tv.section}
    />
  );
}

/** Left/right arrows move between the buttons of a row. */
function arrowFocus(e: KeyboardEvent<HTMLElement>) {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const buttons = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
  );
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  e.preventDefault();
  buttons[
    Math.max(
      0,
      Math.min(buttons.length - 1, at + (e.key === "ArrowRight" ? 1 : -1)),
    )
  ]?.focus();
}

/** Opens a title's detail once it is loaded, ignoring stale clicks. */
function useOpenTitle(section: VodSection) {
  const tv = useTV(),
    client = useQueryClient();
  const mounted = useRef(true);
  const intent = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const cancel = () => {
    intent.current++;
    pending.current?.abort();
    pending.current = null;
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancel();
    };
  }, []);
  useEffect(() => {
    if (tv.target) cancel();
  }, [tv.target]);
  const open = async (item: Item) => {
    const generation = ++intent.current;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const image = document.activeElement?.querySelector(
      "img",
    ) as HTMLImageElement | null;
    await client.prefetchQuery({
      queryKey: ["tv", tv.listId, "detail", section, item.id, tv.visibility],
      queryFn: ({ signal }) =>
        tvAPI.details(
          tv.listId,
          section,
          item.id,
          AbortSignal.any([signal, controller.signal]),
        ),
    });
    if (
      !mounted.current ||
      generation !== intent.current ||
      controller.signal.aborted
    )
      return;
    if (image) image.style.viewTransitionName = "tv-selected-art";
    openWithTransition(() => {
      if (generation === intent.current && !controller.signal.aborted)
        tv.navigate({ section, detailId: item.id, categoryId: tv.categoryId });
    });
  };
  return { open, cancel };
}

function CatalogView({ section }: { section: VodSection }) {
  const tv = useTV();
  const { open, cancel } = useOpenTitle(section);
  const categories =
    tv.summary?.sections[section]?.categories.filter((c) => !c.hidden) || [];
  const category = categories.find((c) => c.id === tv.categoryId);
  if (!categories.length)
    return (
      <EmptyState
        title={`Sem ${section === "movie" ? "filmes" : "séries"} disponíveis`}
        action={<button onClick={tv.openFolders}>Gerir pastas</button>}
      />
    );
  const bar = (extra?: ReactNode) => (
    <CatalogBar section={section} categories={categories} extra={extra} />
  );
  return (
    <section
      className={`tv-catalog tv-catalog-${section}`}
      onClickCapture={cancel}
    >
      {tv.view.history ? (
        <>
          {bar()}
          <History />
        </>
      ) : category ? (
        <>
          {bar()}
          <FolderBrowser section={section} category={category} open={open} />
        </>
      ) : (
        <Discover
          section={section}
          categories={categories}
          open={open}
          bar={bar}
        />
      )}
    </section>
  );
}

function CatalogBar({
  section,
  categories,
  extra,
}: {
  section: VodSection;
  categories: CategoryView[];
  extra?: ReactNode;
}) {
  const tv = useTV();
  const history = !!tv.view.history;
  return (
    <div className="tv-catalog-categories tv-toolbar">
      <button
        aria-pressed={!tv.categoryId && !history}
        onClick={() => tv.navigate({ section })}
      >
        Descobrir · {tv.summary?.sections[section]?.total}
      </button>
      {categories.map((c) => (
        <button
          key={c.id}
          aria-pressed={!history && tv.categoryId === c.id}
          onClick={() => tv.navigate({ section, categoryId: c.id })}
        >
          {c.name} <span>{c.count}</span>
        </button>
      ))}
      <button
        aria-pressed={history}
        onClick={() => tv.navigate({ section, history: true })}
      >
        Histórico
      </button>
      <button onClick={tv.openFolders}>Gerir pastas</button>
      {extra}
    </div>
  );
}

const itemProgress = (
  section: VodSection,
  item: Item,
  progress: ReturnType<typeof useTV>["prefs"]["progress"],
) => {
  const p = section === "movie" ? progress[`movie:${item.id}`] : undefined;
  return p && p.duration > 0 ? Math.min(1, p.position / p.duration) : 0;
};

function PosterRow({
  title,
  note,
  items,
  section,
  open,
  action,
}: {
  title: string;
  note?: string;
  items: Item[];
  section: VodSection;
  open: (item: Item) => void;
  action?: ReactNode;
}) {
  const tv = useTV();
  if (!items.length) return null;
  return (
    <section className="tv-catalog-row tv-discover-row">
      <div className="tv-section-heading">
        <h2>
          {title} {note && <small>{note}</small>}
        </h2>
        {action}
      </div>
      <div className="tv-poster-strip" onKeyDown={arrowFocus}>
        {items.map((item) => (
          <Poster
            key={item.id}
            src={item.poster}
            title={item.name}
            tag={item.language}
            progress={itemProgress(section, item, tv.prefs.progress)}
            onClick={() => open(item)}
          />
        ))}
      </div>
    </section>
  );
}

function Discover({
  section,
  categories,
  open,
  bar,
}: {
  section: VodSection;
  categories: CategoryView[];
  open: (item: Item) => void;
  bar: (extra?: ReactNode) => ReactNode;
}) {
  const tv = useTV();
  const rows = new Set(tv.prefs.discoverRows ?? DEFAULT_DISCOVER_ROWS);
  const query = useQuery({
    queryKey: [...tvKeys.list(tv.listId), section, "discover", tv.visibility],
    queryFn: ({ signal }) => tvAPI.discover(tv.listId, section, signal),
    retry: false,
  });
  const index = useQuery({
    queryKey: tvKeys.search(tv.listId, tv.visibility),
    queryFn: ({ signal }) => tvAPI.search(tv.listId, signal),
    enabled:
      rows.has("continue") &&
      Object.keys(tv.prefs.progress).some((key) =>
        key.startsWith(`${section}:`),
      ),
    staleTime: Infinity,
    retry: false,
  });
  const continuing = continueItems(
    index.data || [],
    tv.prefs.progress,
    section,
  ).slice(0, 12);
  const data = query.data;
  const play = (item: Item) =>
    section === "series"
      ? open(item)
      : tv.play({
          section,
          id: item.id,
          title: item.name,
          categoryId: item.categoryId,
          start: resumePosition(tv.prefs.progress[`movie:${item.id}`]),
        });
  return (
    <>
      {query.isPending ? (
        <Skeleton />
      ) : query.error ? (
        <EmptyState
          title="Não foi possível carregar o Descobrir"
          action={
            <button onClick={() => void query.refetch()}>Tentar de novo</button>
          }
        />
      ) : (
        rows.has("hero") &&
        data &&
        data.hero.length > 0 && (
          <HeroCarousel
            heroes={data.hero}
            section={section}
            onPlay={play}
            onOpen={open}
          />
        )
      )}
      {bar(<RowSettings />)}
      {data?.error && (
        <p className="tv-discover-note" role="status">
          {data.error}
        </p>
      )}
      {rows.has("continue") && continuing.length > 0 && (
        <section className="tv-catalog-row">
          <h2>Continuar a ver</h2>
          <div className="tv-continue-row" onKeyDown={arrowFocus}>
            {continuing.map((c) => (
              <button
                key={c.key}
                onClick={() =>
                  tv.play({
                    section,
                    id: c.entry.id,
                    episodeId: c.episodeId,
                    title: c.entry.n,
                    start: c.progress.position,
                  })
                }
              >
                <span className="tv-eyebrow">{c.entry.c}</span>
                <strong>{c.entry.n}</strong>
                {c.episodeId && <small>Episódio em curso</small>}
                <progress
                  aria-label={`Progresso de ${c.entry.n}`}
                  max={c.progress.duration}
                  value={c.progress.position}
                />
                <small>
                  {Math.floor(c.progress.position / 60)} de{" "}
                  {Math.ceil(c.progress.duration / 60)} min
                </small>
              </button>
            ))}
          </div>
        </section>
      )}
      {data && rows.has("trending") && (
        <PosterRow
          title="Tendências da semana"
          note="TMDB · na tua lista"
          items={data.trending}
          section={section}
          open={open}
        />
      )}
      {data && rows.has("recent") && (
        <PosterRow
          title="Adicionados recentemente"
          items={data.recent}
          section={section}
          open={open}
        />
      )}
      {data &&
        rows.has("genres") &&
        data.genres.map((g) => (
          <PosterRow
            key={g.name}
            title={g.name}
            note="género"
            items={g.items}
            section={section}
            open={open}
          />
        ))}
      {rows.has("folders") &&
        categories
          .filter((c) => c.pinned)
          .slice(0, 4)
          .map((c) => (
            <FolderRow key={c.id} section={section} category={c} open={open} />
          ))}
    </>
  );
}

function HeroCarousel({
  heroes,
  section,
  onPlay,
  onOpen,
}: {
  heroes: DiscoverHero[];
  section: VodSection;
  onPlay: (item: Item) => void;
  onOpen: (item: Item) => void;
}) {
  const [at, setAt] = useState(0),
    [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || heroes.length < 2) return;
    const timer = setInterval(() => {
      if (!document.hidden) setAt((i) => (i + 1) % heroes.length);
    }, HERO_INTERVAL);
    return () => clearInterval(timer);
  }, [paused, heroes.length]);
  const hero = heroes[at % heroes.length];
  const art = hero.backdrop || hero.item.poster;
  const meta = [
    hero.rating !== undefined ? `★ ${hero.rating}` : undefined,
    hero.item.year,
    hero.genres.slice(0, 2).join(" · ") || undefined,
  ].filter((x) => x !== undefined);
  return (
    <div
      className="tv-bento tv-discover"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false);
      }}
    >
      <div
        className="tv-bento-hero tv-discover-hero"
        style={
          art
            ? ({
                backgroundImage: `linear-gradient(90deg,#05090bf0,#05090b99 45%,transparent 75%),linear-gradient(0deg,#04070ad0,transparent 60%),url(${JSON.stringify(art)})`,
              } as CSSProperties)
            : undefined
        }
      >
        <div>
          <span className="tv-eyebrow">
            DESTAQUE ·{" "}
            {hero.backdrop
              ? "TENDÊNCIAS DA SEMANA"
              : "ADICIONADOS RECENTEMENTE"}
          </span>
          <h1>{hero.item.name}</h1>
          {meta.length > 0 && (
            <p className="tv-content-meta">{meta.join(" · ")}</p>
          )}
          {hero.overview && (
            <p className="tv-discover-overview">{hero.overview}</p>
          )}
          <div className="tv-toolbar">
            <button className="tv-primary" onClick={() => onPlay(hero.item)}>
              {section === "series" ? "Episódios ↗" : "▶ Reproduzir"}
            </button>
            <button onClick={() => onOpen(hero.item)}>Mais informação</button>
          </div>
        </div>
      </div>
      {heroes.length > 1 && (
        <div className="tv-discover-dots" aria-label="Destaques">
          {heroes.map((h, i) => (
            <button
              key={h.item.id}
              aria-label={`Destaque ${i + 1}: ${h.item.name}`}
              aria-current={i === at % heroes.length ? "true" : undefined}
              onClick={() => setAt(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function RowSettings() {
  const tv = useTV();
  const [open, setOpen] = useState(false);
  const shown = tv.prefs.discoverRows ?? DEFAULT_DISCOVER_ROWS;
  const toggle = (row: DiscoverRow) =>
    void tv
      .updatePrefs((p) => {
        const current = p.discoverRows ?? DEFAULT_DISCOVER_ROWS;
        return {
          ...p,
          discoverRows: DISCOVER_ROWS.filter((r) =>
            r === row ? !current.includes(r) : current.includes(r),
          ),
        };
      })
      .catch(() => {});
  return (
    <div
      className="tv-row-settings"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ⚙ Personalizar
      </button>
      {open && (
        <div className="tv-row-settings-panel" aria-label="Linhas do Descobrir">
          <strong>Linhas do Descobrir</strong>
          {DISCOVER_ROWS.map((row) => (
            <label key={row}>
              {ROW_LABELS[row]}
              <button
                role="switch"
                aria-checked={shown.includes(row)}
                aria-label={ROW_LABELS[row]}
                onClick={() => toggle(row)}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function FolderRow({
  section,
  category,
  open,
}: {
  section: VodSection;
  category: CategoryView;
  open: (item: Item) => void;
}) {
  const tv = useTV();
  const q = useQuery({
    queryKey: tvKeys.page(tv.listId, section, category.id, 0, tv.visibility),
    queryFn: ({ signal }) =>
      tvAPI.page<Item>(tv.listId, section, category.id, 0, signal),
    retry: false,
  });
  if (q.isPending) return <Skeleton />;
  if (q.error)
    return (
      <button onClick={() => void q.refetch()}>
        Tentar carregar {category.name}
      </button>
    );
  return (
    <PosterRow
      title={category.name}
      note="pasta"
      items={q.data?.items.slice(0, 20) ?? []}
      section={section}
      open={open}
      action={
        <button
          onClick={() => tv.navigate({ section, categoryId: category.id })}
        >
          Ver pasta →
        </button>
      }
    />
  );
}

type Filter = "all" | "favorites" | "unwatched";

function FolderBrowser({
  section,
  category,
  open,
}: {
  section: VodSection;
  category: CategoryView;
  open: (item: Item) => void;
}) {
  const tv = useTV();
  const [page, setPage] = useState(0),
    [filter, setFilter] = useState<Filter>("all"),
    [text, setText] = useState(""),
    [q, setQ] = useState("");
  const sort = tv.prefs.vodSort ?? "default";
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(text.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useQuery({
    queryKey: [
      ...tvKeys.page(tv.listId, section, category.id, page, tv.visibility),
      sort,
      filter,
      q,
    ],
    queryFn: ({ signal }) =>
      tvAPI.page<Item>(tv.listId, section, category.id, page, signal, {
        sort,
        q: q || undefined,
        favorites: filter === "favorites",
        unwatched: filter === "unwatched",
      }),
    placeholderData: (previous) => previous,
    // "Por ver" and "Vistos recentemente" depend on watch progress.
    ...(filter === "unwatched" || sort === "recent" ? { staleTime: 0 } : {}),
    retry: false,
  });
  const total = query.data?.total ?? 0;
  const chooseFilter = (next: Filter) => {
    setFilter(next);
    setPage(0);
  };
  const noun = section === "movie" ? "filmes" : "séries";
  return (
    <>
      <h1 className="tv-folder-title">{category.name}</h1>
      <div className="tv-sortbar">
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`⌕ Procurar em ${category.name}`}
          aria-label={`Procurar em ${category.name}`}
        />
        <div className="tv-toolbar">
          {(
            [
              ["all", "Todos"],
              ["favorites", "★ Favoritos"],
              ["unwatched", "Por ver"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={filter === value}
              onClick={() => chooseFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="tv-sort">
          Ordenar
          <select
            value={sort}
            onChange={(e) => {
              const vodSort = e.target.value as VodSort;
              setPage(0);
              void tv.updatePrefs((p) => ({ ...p, vodSort })).catch(() => {});
            }}
          >
            {(Object.keys(SORT_LABELS) as VodSort[]).map((value) => (
              <option key={value} value={value}>
                {SORT_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <small>
          {total} {noun}
        </small>
      </div>
      {query.isPending ? (
        <Skeleton />
      ) : query.error ? (
        <EmptyState
          title="Não foi possível carregar esta pasta"
          action={
            <button onClick={() => void query.refetch()}>Tentar de novo</button>
          }
        />
      ) : !query.data?.items.length ? (
        <EmptyState
          title={
            q || filter !== "all"
              ? "Nada corresponde a estes filtros"
              : "Esta pasta está vazia"
          }
        />
      ) : (
        <section className="tv-catalog-row">
          <div className="tv-poster-grid" onKeyDown={arrowFocus}>
            {query.data.items.map((item) => (
              <Poster
                key={item.id}
                src={item.poster}
                title={item.name}
                tag={item.language}
                progress={itemProgress(section, item, tv.prefs.progress)}
                onClick={() => open(item)}
              />
            ))}
          </div>
          <div className="tv-pagination">
            <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              ← Anterior
            </button>
            <span>
              Página {page + 1} de {Math.max(1, Math.ceil(total / PAGE_SIZE))}
            </span>
            <button
              disabled={(page + 1) * PAGE_SIZE >= total}
              onClick={() => setPage((p) => p + 1)}
            >
              Seguinte →
            </button>
          </div>
        </section>
      )}
    </>
  );
}

function ago(at: number, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 60) return `há ${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 2) return "ontem";
  if (days < 7) return `há ${days} dias`;
  return new Date(at).toLocaleDateString("pt-PT", {
    day: "numeric",
    month: "short",
  });
}

function History() {
  const tv = useTV();
  const [confirming, setConfirming] = useState(false);
  const query = useQuery({
    queryKey: [...tvKeys.list(tv.listId), "history", tv.visibility],
    queryFn: ({ signal }) => tvAPI.history(tv.listId, signal),
    // Built from watch progress, which changes while watching.
    staleTime: 0,
    retry: false,
  });
  // Removals show at once: an entry stays only while its progress does.
  const entries = (query.data ?? []).filter((e) =>
    e.section === "movie"
      ? `movie:${e.id}` in tv.prefs.progress
      : Object.keys(tv.prefs.progress).some((k) =>
          k.startsWith(`series:${e.id}:`),
        ),
  );
  const forget = (match: (key: string) => boolean) =>
    void tv
      .updatePrefs((p) => ({
        ...p,
        progress: Object.fromEntries(
          Object.entries(p.progress).filter(([key]) => !match(key)),
        ),
      }))
      .catch(() => {});
  const remove = (e: HistoryEntry) =>
    forget((key) =>
      e.section === "movie"
        ? key === `movie:${e.id}`
        : key.startsWith(`series:${e.id}:`),
    );
  const resume = (e: HistoryEntry) => {
    const finished = isWatched(e);
    if (e.section === "series" && (finished || !e.episodeId))
      return tv.navigate({ section: "series", detailId: e.id });
    tv.play({
      section: e.section,
      id: e.id,
      episodeId: e.episodeId,
      title: e.name,
      start: finished ? 0 : resumePosition(e),
    });
  };
  return (
    <section className="tv-history">
      <div className="tv-section-heading">
        <h1 className="tv-folder-title">Histórico</h1>
        {entries.length > 0 &&
          (confirming ? (
            <div className="tv-toolbar">
              <button
                className="tv-danger"
                onClick={() => {
                  setConfirming(false);
                  forget((key) => /^(movie|series):/.test(key));
                }}
              >
                Apagar todo o histórico
              </button>
              <button onClick={() => setConfirming(false)}>Cancelar</button>
            </div>
          ) : (
            <button onClick={() => setConfirming(true)}>Limpar tudo</button>
          ))}
      </div>
      {query.isPending ? (
        <Skeleton />
      ) : query.error ? (
        <EmptyState
          title="Não foi possível carregar o histórico"
          action={
            <button onClick={() => void query.refetch()}>Tentar de novo</button>
          }
        />
      ) : !entries.length ? (
        <EmptyState title="Ainda não viste nada nesta lista." />
      ) : (
        <div className="tv-history-grid">
          {entries.map((e) => (
            <article key={`${e.section}:${e.id}`} className="tv-history-card">
              <button
                className="tv-history-open"
                aria-label={`Continuar ${e.name}`}
                onClick={() => resume(e)}
              >
                {e.poster ? (
                  <img src={e.poster} alt="" loading="lazy" />
                ) : (
                  <span>{e.name.slice(0, 2)}</span>
                )}
                <progress
                  aria-hidden="true"
                  value={e.duration > 0 ? e.position / e.duration : 0}
                  max={1}
                />
              </button>
              <div>
                <strong>{e.name}</strong>
                <small>
                  {e.section === "movie" ? "Filme" : "Série"} ·{" "}
                  {ago(e.updatedAt)}
                  {isWatched(e) ? " · visto" : ""}
                </small>
                <button
                  aria-label={`Remover ${e.name} do histórico`}
                  onClick={() => remove(e)}
                >
                  Remover
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
