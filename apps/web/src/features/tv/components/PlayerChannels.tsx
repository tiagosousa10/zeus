import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI } from "../services/data";
import { toggleFavorite } from "../models/helpers";
import { liveFolders } from "../models/folders";
import type { TVChannel } from "../models/types";
import { Icon } from "../../../shared/player/icons";

const PAGE = 48;
const clock = (value: number) =>
  new Date(value).toLocaleTimeString("pt-PT", {
    hour: "2-digit",
    minute: "2-digit",
  });

/** Channel browser inside the player: browsing never changes what is playing. */
export function PlayerChannels({ onClose }: { onClose: () => void }) {
  const tv = useTV();
  const target = tv.target!;
  const folders = liveFolders(tv.summary, tv.prefs);
  const [category, setCategory] = useState(
    target.categoryId && folders.some((f) => f.id === target.categoryId)
      ? target.categoryId
      : (folders[0]?.id ?? ""),
  );
  const [filter, setFilter] = useState("Todos");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  // The current channel's page opens first; any filter starts again at page 0.
  const [page, setPage] = useState<number | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 200);
    return () => clearTimeout(timer);
  }, [typed]);
  const anchored = page === null && !q && filter === "Todos";
  const channels = useQuery({
    queryKey: [
      "tv",
      tv.listId,
      "player-channels",
      category,
      filter,
      q,
      page,
      tv.prefs.liveSort,
      tv.visibility,
    ],
    enabled: !!category,
    queryFn: ({ signal }) =>
      tvAPI.page<TVChannel>(tv.listId, "live", category, page ?? 0, signal, {
        q: q || undefined,
        favorites: filter === "Favoritos",
        tag: filter !== "Todos" && filter !== "Favoritos" ? filter : undefined,
        anchor:
          anchored && target.categoryId === category ? target.id : undefined,
        sort:
          tv.prefs.liveSort === "name" || tv.prefs.liveSort === "number"
            ? tv.prefs.liveSort
            : undefined,
      }),
  });
  const epg = useQuery({
    queryKey: ["tv", tv.listId, "now", category, tv.visibility],
    enabled: !!category,
    queryFn: ({ signal }) => tvAPI.now(tv.listId, category, signal),
    refetchInterval: 60000,
  });
  const data = channels.data;
  const currentPage = data?.page ?? 0;
  const restart = () => setPage(0);
  return (
    <section
      id="tv-player-channels"
      className="zp-side zp-ui tv-player-channels"
      aria-label="Canais"
    >
      <header className="zp-side__head">
        <h2>Canais</h2>
        <button
          className="zp-ib zp-ib--sm"
          aria-label="Fechar canais"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <select
        className="zp-field"
        aria-label="Categoria"
        value={category}
        onChange={(e) => {
          setCategory(e.target.value);
          restart();
        }}
      >
        {folders.map((folder) => (
          <option key={folder.id} value={folder.id}>
            {folder.name} · {folder.count}
          </option>
        ))}
      </select>
      <input
        className="zp-field"
        type="search"
        aria-label="Procurar nesta categoria"
        placeholder={`Procurar em ${folders.find((f) => f.id === category)?.name ?? "canais"}`}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          restart();
        }}
      />
      <div className="zp-chips" role="group" aria-label="Filtros">
        {["Todos", "Favoritos", ...(data?.tags ?? [])].map((tag) => (
          <button
            key={tag}
            aria-pressed={filter === tag}
            onClick={() => {
              setFilter(tag);
              restart();
            }}
          >
            {tag === "Favoritos" ? "★ " : ""}
            {tag}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {channels.isPending ? (
        <p className="zp-empty" role="status">
          A carregar canais…
        </p>
      ) : channels.error ? (
        <p className="zp-empty" role="alert">
          Não foi possível carregar os canais.{" "}
          <button className="zp-pill" onClick={() => void channels.refetch()}>
            Tentar de novo
          </button>
        </p>
      ) : !data?.items.length ? (
        <p className="zp-empty">Nenhum canal encontrado.</p>
      ) : (
        <ol className="zp-channels">
          {data.items.map((channel, index) => {
            const programme = epg.data?.[channel.id]?.now;
            const ratio = programme
              ? Math.min(
                  1,
                  Math.max(
                    0,
                    (Date.now() - programme.start) /
                      (programme.stop - programme.start),
                  ),
                )
              : 0;
            const favorite = tv.prefs.favorites.live.includes(channel.id);
            return (
              <li key={channel.id}>
                <button
                  aria-pressed={channel.id === target.id}
                  onClick={() => {
                    onClose();
                    if (channel.id !== target.id)
                      tv.play({
                        section: "live",
                        id: channel.id,
                        title: channel.name,
                        categoryId: channel.categoryId,
                      });
                  }}
                >
                  <span className="zp-channels__n">
                    {channel.number ?? currentPage * PAGE + index + 1}
                  </span>
                  <span className="zp-logo">
                    {channel.logo ? (
                      <img src={channel.logo} alt="" />
                    ) : (
                      channel.name.slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <span className="zp-channels__t">
                    <strong>{channel.name}</strong>
                    <small>
                      {programme
                        ? `${programme.title} · ${clock(programme.start)}`
                        : "Sem informação de programa"}
                    </small>
                    {programme && (
                      <i className="zp-channels__bar">
                        <i style={{ width: `${ratio * 100}%` }} />
                      </i>
                    )}
                  </span>
                </button>
                <button
                  className={`zp-ib zp-ib--sm zp-star ${favorite ? "is-on" : ""}`}
                  aria-label={`${favorite ? "Remover" : "Adicionar"} ${channel.name} ${favorite ? "dos" : "aos"} favoritos`}
                  aria-pressed={favorite}
                  onClick={() => {
                    setError("");
                    void tv
                      .updatePrefs((p) => toggleFavorite(p, "live", channel.id))
                      .catch(() =>
                        setError("Não foi possível guardar o favorito."),
                      );
                  }}
                >
                  {favorite ? "★" : "☆"}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {data && data.total > PAGE && (
        <div className="zp-row zp-channels__pages">
          <button
            className="zp-pill"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            Anteriores
          </button>
          <small>
            {currentPage * PAGE + 1}–
            {Math.min(data.total, (currentPage + 1) * PAGE)} de {data.total}
          </small>
          <button
            className="zp-pill"
            disabled={(currentPage + 1) * PAGE >= data.total}
            onClick={() => setPage(currentPage + 1)}
          >
            Mais canais
          </button>
        </div>
      )}
    </section>
  );
}
