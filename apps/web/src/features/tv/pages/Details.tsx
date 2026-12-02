import {
  useEffect,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI } from "../services/data";
import { EmptyState, Modal, Poster, Skeleton } from "../components/ui";
import { downloadState, useDownloads } from "../hooks/useDownloads";
import {
  isGenericEpisodeTitle,
  isWatched,
  nextEpisode,
  openWithTransition,
  orderedEpisodes,
  resumePosition,
} from "../models/catalog-helpers";
import type {
  TVEpisode,
  TVExtra,
  TVMovieDetail,
  TitleVersion,
} from "../models/types";

type VodSection = "movie" | "series";

export default function Details() {
  const tv = useTV();
  return tv.section === "live" ? null : (
    <Detail
      key={`${tv.listId}:${tv.section}:${tv.view.detailId}:${tv.visibility}`}
      section={tv.section}
    />
  );
}

const minutes = (m: number) =>
  m >= 60
    ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`
    : `${m} min`;
const airDate = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("pt-PT", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

function Detail({ section }: { section: VodSection }) {
  const tv = useTV(),
    id = tv.view.detailId!,
    [season, setSeason] = useState<number>(),
    [page, setPage] = useState(0),
    [dialog, setDialog] = useState<"versions" | "match" | null>(null);
  const q = useQuery({
    queryKey: ["tv", tv.listId, "detail", section, id, tv.visibility],
    queryFn: ({ signal }) => tvAPI.details(tv.listId, section, id, signal),
    retry: false,
  });
  const match = tv.prefs.tmdbMatch?.[`${section}:${id}`];
  const extraQuery = useQuery({
    queryKey: [
      "tv",
      tv.listId,
      "extra",
      section,
      id,
      match ?? "auto",
      tv.prefs.versionLanguage,
      tv.visibility,
    ],
    queryFn: ({ signal }) => tvAPI.extra(tv.listId, section, id, signal),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const versionsQuery = useQuery({
    queryKey: [
      "tv",
      tv.listId,
      "versions",
      section,
      id,
      tv.prefs.versionLanguage,
      tv.visibility,
    ],
    queryFn: ({ signal }) => tvAPI.versions(tv.listId, section, id, signal),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const downloads = useDownloads();
  const d = q.data;
  const back = () => tv.navigate({ section, categoryId: tv.categoryId });
  if (q.isPending) return <Skeleton />;
  if (q.error || !d)
    return (
      <EmptyState
        title="Não foi possível abrir este conteúdo"
        action={
          <>
            <button onClick={() => void q.refetch()}>Tentar de novo</button>
            <button onClick={back}>Voltar</button>
          </>
        }
      >
        O conteúdo pode já não estar disponível nesta lista.
      </EmptyState>
    );
  const extraResult = extraQuery.data;
  const extra = extraResult?.extra ?? undefined;
  const versions = versionsQuery.data ?? [];
  const series = "seasons" in d ? d : undefined,
    movie = series ? undefined : (d as TVMovieDetail);
  const seasons = series
    ? [...series.seasons].sort((a, b) => a.number - b.number)
    : [];
  const active = seasons.find((s) => s.number === season) || seasons[0];
  const episodes = orderedEpisodes(active?.episodes || []);
  const next = series
    ? nextEpisode(
        seasons.flatMap((s) => s.episodes),
        tv.prefs.progress,
        id,
      )
    : undefined;
  const tmdbEpisode = (e: TVEpisode) =>
    extra?.episodes.find((x) => x.season === e.season && x.number === e.number);
  const episodeTitle = (e: TVEpisode) => {
    const fromTmdb = tmdbEpisode(e)?.title;
    return fromTmdb && isGenericEpisodeTitle(e.title, d.name)
      ? fromTmdb
      : e.title;
  };
  const progress = tv.prefs.progress[`movie:${id}`];
  const resume = resumePosition(progress);
  const play = (episode?: TVEpisode, start?: number) =>
    tv.play({
      section,
      id,
      episodeId: episode?.id,
      title: episode ? `${d.name} · ${episodeTitle(episode)}` : d.name,
      categoryId: d.categoryId,
      start:
        start ??
        (episode
          ? resumePosition(tv.prefs.progress[`series:${id}:${episode.id}`])
          : resume),
    });
  const favorite = tv.prefs.favorites[section].includes(id);
  const toggle = () =>
    void tv
      .updatePrefs((p) => ({
        ...p,
        favorites: {
          ...p.favorites,
          [section]: p.favorites[section].includes(id)
            ? p.favorites[section].filter((x) => x !== id)
            : [...p.favorites[section], id],
        },
      }))
      .catch(() => {});
  const setMatch = (value: number | undefined) =>
    void tv
      .updatePrefs((p) => {
        const tmdbMatch = { ...p.tmdbMatch };
        if (value === undefined) delete tmdbMatch[`${section}:${id}`];
        else tmdbMatch[`${section}:${id}`] = value;
        return { ...p, tmdbMatch };
      })
      .catch(() => {});
  const chooseVersion = (v: TitleVersion) => {
    setDialog(null);
    void tv
      .updatePrefs((p) =>
        v.language ? { ...p, versionLanguage: v.language } : p,
      )
      .catch(() => {});
    if (v.id === id) return;
    if (section === "movie")
      tv.play({
        section,
        id: v.id,
        title: v.name,
        start: resumePosition(tv.prefs.progress[`movie:${v.id}`]),
      });
    else tv.navigate({ section, detailId: v.id, categoryId: tv.categoryId });
  };
  const poster = extra?.poster || d.poster;
  const art = extra?.backdrop || d.backdrop || poster;
  const genre = extra?.genres.slice(0, 3).join(" · ") || d.genre;
  const runtime = extra?.runtime ?? movie?.durationMin;
  const metadata = [
    d.year,
    series
      ? `${seasons.length} temporada${seasons.length === 1 ? "" : "s"}`
      : undefined,
    runtime && movie ? minutes(runtime) : undefined,
    extra?.certification || movie?.age,
  ].filter((x) => x !== undefined && x !== "");
  const ratings = [
    extra?.rating !== undefined
      ? `★ TMDB ${String(extra.rating).replace(".", ",")}${extra.votes ? ` (${extra.votes.toLocaleString("pt-PT")})` : ""}`
      : undefined,
    d.rating !== undefined ? `★ Lista ${d.rating}` : undefined,
  ].filter((x) => x !== undefined);
  const trailer = extra?.trailer
    ? `https://www.youtube.com/watch?v=${extra.trailer}`
    : movie?.trailer && /^[\w-]{6,20}$/.test(movie.trailer)
      ? `https://www.youtube.com/watch?v=${movie.trailer}`
      : undefined;
  const nextAir = extra?.nextEpisode;
  const crew = extra?.crew.length
    ? extra.crew.map((p) => `${p.name} (${p.role})`).join(" · ")
    : movie?.director;
  const actions = (
    <>
      {trailer && (
        <a
          className="tv-button"
          href={trailer}
          target="_blank"
          rel="noreferrer"
        >
          ▶ Trailer
        </a>
      )}
      <button aria-pressed={favorite} onClick={toggle}>
        {favorite ? "★ Favorito" : "☆ Adicionar aos favoritos"}
      </button>
      {versions.length > 1 && (
        <button onClick={() => setDialog("versions")}>
          🌐 {versions.length} versões
        </button>
      )}
      {downloads.enabled && movie && (
        <DownloadButton
          label="⬇ Descarregar"
          state={downloadState(downloads.find(tv.listId, "movie", id))}
          onDownload={() =>
            void downloads.add({ listId: tv.listId, section: "movie", id })
          }
          onOpen={() => tv.navigate({ section, downloads: true })}
        />
      )}
      {downloads.enabled && series && active && (
        <button
          onClick={() => {
            for (const e of episodes)
              if (!downloads.find(tv.listId, "series", id, e.id))
                void downloads.add({
                  listId: tv.listId,
                  section: "series",
                  id,
                  episodeId: e.id,
                });
          }}
        >
          ⬇ Descarregar {active.name || `temporada ${active.number}`}
        </button>
      )}
    </>
  );
  return (
    <section
      className={`tv-detail tv-detail-${section}`}
      style={
        art
          ? ({ "--detail-art": `url(${JSON.stringify(art)})` } as CSSProperties)
          : undefined
      }
    >
      <button className="tv-detail-back" onClick={back}>
        ← Voltar
      </button>
      <div className="tv-detail-panel">
        {series && (
          <aside className="tv-detail-aside">
            {poster ? (
              <img className="tv-detail-poster" src={poster} alt={d.name} />
            ) : (
              <div className="tv-detail-poster tv-art-missing">{d.name}</div>
            )}
            {next && (
              <button
                className="tv-primary"
                onClick={() => play(next.episode, next.resume)}
              >
                ▶ {next.resume ? "Continuar" : "Próximo"} · T
                {next.episode.season} · E{next.episode.number}
              </button>
            )}
          </aside>
        )}
        <div className="tv-detail-copy">
          <span className="tv-eyebrow">
            {genre || (series ? "SÉRIE" : "FILME")}
          </span>
          <h1>{d.name}</h1>
          {(metadata.length > 0 || ratings.length > 0 || nextAir) && (
            <div className="tv-detail-tags">
              {metadata.map((m, i) => (
                <span key={i}>{m}</span>
              ))}
              {ratings.map((r) => (
                <span key={r} className="tv-rating">
                  {r}
                </span>
              ))}
              {nextAir && (
                <span>
                  Novo episódio
                  {nextAir.airDate ? ` ${airDate(nextAir.airDate)}` : ""} · T
                  {nextAir.season} E{nextAir.number}
                </span>
              )}
            </div>
          )}
          {(extra?.overview || d.plot) && (
            <p className="tv-synopsis">{d.plot || extra?.overview}</p>
          )}
          {movie && (
            <>
              <button className="tv-resume" onClick={() => play()}>
                <span
                  className="tv-ring"
                  style={
                    {
                      "--progress": `${progress && progress.duration > 0 ? Math.min(1, progress.position / progress.duration) * 360 : 0}deg`,
                    } as CSSProperties
                  }
                >
                  ▶
                </span>
                <span>
                  <strong>{resume > 0 ? "Continuar" : "Reproduzir"}</strong>
                  {resume > 0 && (
                    <small>
                      {Math.floor(resume / 60)} de{" "}
                      {Math.ceil(progress.duration / 60)} min
                    </small>
                  )}
                </span>
              </button>
              <div className="tv-toolbar">
                <button onClick={() => play(undefined, 0)}>Do início</button>
                {actions}
              </div>
            </>
          )}
          {series && <div className="tv-toolbar">{actions}</div>}
          {series &&
            (seasons.length > 0 ? (
              <>
                <div className="tv-season-tabs" aria-label="Temporadas">
                  {seasons.map((s) => (
                    <button
                      key={s.number}
                      aria-pressed={active?.number === s.number}
                      onClick={() => {
                        setSeason(s.number);
                        setPage(0);
                      }}
                    >
                      {s.name || `Temporada ${s.number}`}
                    </button>
                  ))}
                </div>
                <div
                  className="tv-episodes"
                  onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                    const direction =
                      event.key === "ArrowRight"
                        ? 1
                        : event.key === "ArrowLeft"
                          ? -1
                          : 0;
                    if (!direction) return;
                    const nodes = Array.from(
                      event.currentTarget.querySelectorAll<HTMLButtonElement>(
                        "button",
                      ),
                    );
                    const at = nodes.indexOf(
                      document.activeElement as HTMLButtonElement,
                    );
                    if (at < 0) return;
                    event.preventDefault();
                    nodes[
                      Math.max(0, Math.min(nodes.length - 1, at + direction))
                    ]?.focus();
                  }}
                >
                  {episodes.slice(page * 24, page * 24 + 24).map((e) => {
                    const p = tv.prefs.progress[`series:${id}:${e.id}`],
                      ratio =
                        p && p.duration > 0
                          ? Math.min(1, p.position / p.duration)
                          : 0,
                      watched = isWatched(p),
                      info = tmdbEpisode(e),
                      thumb = e.thumb || info?.still,
                      plot = e.plot || info?.overview,
                      isNext = next?.episode.id === e.id;
                    const saved = downloads.enabled
                      ? downloads.find(tv.listId, "series", id, e.id)
                      : undefined;
                    return (
                      <div className="tv-episode-wrap" key={e.id}>
                        <button
                          className={`tv-episode ${watched ? "is-watched" : ""} ${isNext ? "is-next" : ""}`}
                          onClick={() => play(e, watched ? 0 : undefined)}
                        >
                          <div>
                            {thumb ? (
                              <img src={thumb} alt="" loading="lazy" />
                            ) : (
                              <span className="tv-episode-number">
                                {String(e.number).padStart(2, "0")}
                              </span>
                            )}
                            {ratio > 0 && (
                              <progress
                                aria-label={`Progresso de ${episodeTitle(e)}`}
                                value={ratio}
                                max={1}
                              />
                            )}
                          </div>
                          <strong>
                            {e.number} · {episodeTitle(e)}
                            {watched ? " ✓" : ""}
                          </strong>
                          <small>
                            {[
                              e.durationMin
                                ? `${e.durationMin} min`
                                : undefined,
                              watched
                                ? "Visto"
                                : ratio > 0 && p
                                  ? `${Math.floor(p.position / 60)} min vistos`
                                  : undefined,
                              isNext ? "A seguir" : undefined,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                          {plot && <p>{plot}</p>}
                        </button>
                        {downloads.enabled && (
                          <button
                            className="tv-episode-download"
                            aria-label={
                              saved
                                ? `${episodeTitle(e)}: ${downloadState(saved)}`
                                : `Descarregar ${episodeTitle(e)}`
                            }
                            onClick={() =>
                              saved
                                ? tv.navigate({ section, downloads: true })
                                : void downloads.add({
                                    listId: tv.listId,
                                    section: "series",
                                    id,
                                    episodeId: e.id,
                                  })
                            }
                          >
                            {saved ? downloadState(saved) : "⬇"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {episodes.length > 24 && (
                  <div className="tv-pagination">
                    <button
                      disabled={!page}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      ← Anteriores
                    </button>
                    <span>
                      {page + 1} / {Math.ceil(episodes.length / 24)}
                    </span>
                    <button
                      disabled={(page + 1) * 24 >= episodes.length}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Seguintes →
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p>Sem episódios disponíveis nesta lista.</p>
            ))}
          {extra && extra.cast.length > 0 ? (
            <div className="tv-cast">
              <span className="tv-eyebrow">ELENCO</span>
              <ul className="tv-cast-list">
                {extra.cast.map((person) => (
                  <li key={`${person.name}:${person.role}`}>
                    {person.photo ? (
                      <img src={person.photo} alt="" loading="lazy" />
                    ) : (
                      <span aria-hidden="true">{person.name.slice(0, 1)}</span>
                    )}
                    <strong>{person.name}</strong>
                    {person.role && <small>{person.role}</small>}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            d.cast?.length > 0 && (
              <div className="tv-cast">
                <span className="tv-eyebrow">ELENCO</span>
                <p>{d.cast.join(" · ")}</p>
              </div>
            )
          )}
          {crew && (
            <p className="tv-crew">
              <span className="tv-eyebrow">
                {extra?.crew.length ? "EQUIPA" : "REALIZAÇÃO"}
              </span>
              <br />
              {crew}
            </p>
          )}
          {extra && extra.related.length > 0 && (
            <section className="tv-catalog-row tv-discover-row">
              <h2>Mais como este na tua lista</h2>
              <div className="tv-poster-strip">
                {extra.related.map((item) => (
                  <Poster
                    key={item.id}
                    src={item.poster}
                    title={item.name}
                    tag={item.language}
                    onClick={() =>
                      openWithTransition(() =>
                        tv.navigate({
                          section,
                          detailId: item.id,
                          categoryId: tv.categoryId,
                        }),
                      )
                    }
                  />
                ))}
              </div>
            </section>
          )}
          <TmdbBanner
            match={extraResult?.match}
            extra={extra}
            error={extraResult?.error}
            onChange={() => setDialog("match")}
            onHide={() => setMatch(0)}
            onShow={() => setMatch(undefined)}
          />
        </div>
      </div>
      {dialog === "versions" && (
        <VersionsDialog
          versions={versions}
          current={id}
          onChoose={chooseVersion}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "match" && (
        <MatchDialog
          section={section}
          initial={extra?.title || d.name}
          onChoose={(tmdbId) => {
            setDialog(null);
            setMatch(tmdbId);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}

function DownloadButton({
  label,
  state,
  onDownload,
  onOpen,
}: {
  label: string;
  state: string;
  onDownload: () => void;
  onOpen: () => void;
}) {
  return state ? (
    <button onClick={onOpen} aria-label={`Download: ${state}`}>
      ⬇ {state}
    </button>
  ) : (
    <button onClick={onDownload}>{label}</button>
  );
}

function TmdbBanner({
  match,
  extra,
  error,
  onChange,
  onHide,
  onShow,
}: {
  match?: "auto" | "manual" | "off" | "none";
  extra?: TVExtra;
  error?: string;
  onChange: () => void;
  onHide: () => void;
  onShow: () => void;
}) {
  if (!match) return null;
  if (match === "off")
    return (
      <p className="tv-tmdb-banner">
        ⓘ Informação extra desligada ·{" "}
        <button onClick={onShow}>Mostrar informação do TMDB</button>
      </p>
    );
  if (match === "none" && !extra)
    return error ? (
      <p className="tv-tmdb-banner" role="status">
        ⓘ {error}
      </p>
    ) : null;
  return (
    <p className="tv-tmdb-banner">
      ⓘ {error ? error : "Informação do TMDB"} ·{" "}
      {match === "manual" ? "Escolhida por ti · " : "Título errado? "}
      <button onClick={onChange}>Mudar</button> ·{" "}
      <button onClick={onHide}>Não mostrar informação extra</button>
    </p>
  );
}

function VersionsDialog({
  versions,
  current,
  onChoose,
  onClose,
}: {
  versions: TitleVersion[];
  current: string;
  onChoose: (v: TitleVersion) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Escolher a versão" onClose={onClose} className="tv-versions">
      <p>O mesmo título noutras pastas da tua lista.</p>
      <div className="tv-version-list">
        {versions.map((v) => (
          <button
            key={v.id}
            aria-current={v.id === current ? "true" : undefined}
            onClick={() => onChoose(v)}
          >
            <span className="tv-version-tag">{v.language ?? "—"}</span>
            <span>
              <strong>{v.name}</strong>
              <small>
                {[
                  v.category,
                  v.year,
                  v.rating !== undefined ? `★ ${v.rating}` : undefined,
                  v.id === current ? "a ver" : undefined,
                ]
                  .filter((x) => x !== undefined && x !== "")
                  .join(" · ")}
              </small>
            </span>
            <span aria-hidden="true">▶</span>
          </button>
        ))}
      </div>
      <small>A língua escolhida passa a vir primeiro nas próximas vezes.</small>
    </Modal>
  );
}

function MatchDialog({
  section,
  initial,
  onChoose,
  onClose,
}: {
  section: VodSection;
  initial: string;
  onChoose: (tmdbId: number) => void;
  onClose: () => void;
}) {
  const tv = useTV();
  const [text, setText] = useState(initial),
    [term, setTerm] = useState(initial);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    queryKey: ["tv", tv.listId, "tmdb-search", section, term],
    queryFn: ({ signal }) => tvAPI.tmdbSearch(tv.listId, section, term, signal),
    enabled: term.length > 0,
    retry: false,
  });
  return (
    <Modal
      title="Escolher o título certo"
      onClose={onClose}
      className="tv-match"
    >
      <input
        type="search"
        value={text}
        aria-label="Procurar no TMDB"
        onChange={(e) => setText(e.target.value)}
      />
      {results.isFetching && !results.data ? (
        <Skeleton />
      ) : results.error ? (
        <p role="alert">{(results.error as Error).message}</p>
      ) : results.data && !results.data.length ? (
        <p>Sem resultados no TMDB.</p>
      ) : (
        <div className="tv-match-list">
          {results.data?.map((r) => (
            <button key={r.id} onClick={() => onChoose(r.id)}>
              {r.poster ? (
                <img src={r.poster} alt="" loading="lazy" />
              ) : (
                <span aria-hidden="true">{r.title.slice(0, 2)}</span>
              )}
              <span>
                <strong>
                  {r.title}
                  {r.year ? ` (${r.year})` : ""}
                </strong>
                {r.overview && <small>{r.overview}</small>}
              </span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
