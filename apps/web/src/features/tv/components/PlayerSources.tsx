import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI } from "../services/data";
import type { Source } from "../models/types";
import { Icon } from "../../../shared/player/icons";

/** The same content in the member's other lists, to switch by hand. */
export function PlayerSources({
  queryKey,
  current,
  onChoose,
  onClose,
}: {
  queryKey: unknown[];
  current?: Source;
  onChoose: (source: Source | undefined) => void;
  onClose: () => void;
}) {
  const tv = useTV();
  const target = tv.target!;
  const sources = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      tvAPI.sources(
        tv.listId,
        target.section,
        target.id,
        target.episodeId,
        signal,
      ),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const tried = new Set(target.failover?.tried ?? []);
  const home = `${tv.listId}:${target.id}`;
  return (
    <section className="zp-side zp-ui tv-player-sources" aria-label="Fontes">
      <header className="zp-side__head">
        <h2>Fontes</h2>
        <button
          className="zp-ib zp-ib--sm"
          aria-label="Fechar fontes"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <p className="zp-hint">O mesmo conteúdo nas tuas outras listas.</p>
      <ul className="tv-sources">
        <li className={!current ? "is-now" : tried.has(home) ? "is-bad" : ""}>
          <span>
            <strong>{tv.list?.name}</strong>
            <small>
              {!current
                ? "A ver"
                : tried.has(home)
                  ? "Falhou"
                  : "Lista original"}
            </small>
          </span>
          {current && (
            <button className="zp-pill" onClick={() => onChoose(undefined)}>
              Usar
            </button>
          )}
        </li>
        {sources.data?.map((s) => {
          const key = `${s.listId}:${s.id}`;
          const now = current?.listId === s.listId && current.id === s.id;
          return (
            <li
              key={key}
              className={now ? "is-now" : tried.has(key) ? "is-bad" : ""}
            >
              <span>
                <strong>{s.listName}</strong>
                <small>
                  {s.name}
                  {now ? " · a ver" : tried.has(key) ? " · falhou" : ""}
                </small>
              </span>
              {!now && (
                <button className="zp-pill" onClick={() => onChoose(s)}>
                  Usar
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {sources.isPending ? (
        <p className="zp-empty">A procurar noutras listas…</p>
      ) : sources.error ? (
        <p className="zp-empty" role="alert">
          {(sources.error as Error).message}
        </p>
      ) : (
        !sources.data?.length && (
          <p className="zp-empty">Não está noutras listas tuas.</p>
        )
      )}
    </section>
  );
}
