import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Page } from "../../shell/components/Layout";
import { loadSources } from "../services/title";
import { useMemberState } from "../../../shared/hooks/session";
import { metadata } from "../services/catalog";
import {
  backdrop,
  genreName,
  playbackKey,
  progressRatio,
  streamFacts,
  type Episode,
  type Media,
  type ProgressEntry,
  type Stream,
} from "../models/media";
import {
  addonStatus,
  chooseInitialEpisode as initialEpisode,
  pickBestSource,
  sourceKey,
} from "../models/sources";
import "../styles/cinema.css";
import "../styles/cinema-reference.css";
import { cursorLight, lightning } from "../../../shared/graphics/fx.js";
// Fontes externas abrem o site no browser; nunca entram no leitor do Zeus.
function SourceAction({
  externalUrl,
  onPlay,
  children,
}: {
  externalUrl?: string;
  onPlay: () => void;
  children: ReactNode;
}) {
  return externalUrl ? (
    <a
      className="t-src"
      href={externalUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  ) : (
    <button className="t-src" onClick={onPlay}>
      {children}
    </button>
  );
}
export default function Title() {
  const params = new URLSearchParams(location.search),
    id = params.get("id") ?? "",
    type = params.get("type") === "series" ? "series" : "movie";
  const { state, save, loading: stateLoading } = useMemberState();
  const library = state.library as Media[],
    progress = state.progress as Record<string, ProgressEntry>;
  const [season, setSeason] = useState<number | undefined>();
  const [episode, setEpisode] = useState<Episode | undefined>();
  const [sort, setSort] = useState("quality");
  const [cacheOnly, setCacheOnly] = useState(false);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [dock, setDock] = useState(false);
  const [autoplay, setAutoplay] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [rawOpen, setRawOpen] = useState<string>();
  const playButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!playButton.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setDock(!entry.isIntersecting),
      { threshold: 0 },
    );
    observer.observe(playButton.current);
    return () => observer.disconnect();
  }, []);
  const figure = useRef<HTMLDivElement>(null);
  const bolts = useRef<HTMLCanvasElement>(null);
  const meta = useQuery({
    queryKey: ["meta", type, id],
    queryFn: ({ signal }) => metadata(type, id, signal),
    staleTime: 300000,
  });
  const videos = useMemo(
    () =>
      (meta.data?.videos ?? [])
        .filter((item) => item.season > 0 && item.episode > 0)
        .sort((a, b) => a.season - b.season || a.episode - b.episode),
    [meta.data],
  );
  const chooseInitialEpisode = useEffectEvent(() => {
    if (!videos.length || stateLoading) return;
    const current = initialEpisode(
      videos,
      progress,
      params.has("s")
        ? { season: Number(params.get("s")), episode: Number(params.get("e")) }
        : undefined,
    );
    setEpisode(current);
    setSeason(current.season);
  });
  useEffect(() => {
    chooseInitialEpisode();
  }, [videos, stateLoading]);
  // The painted warrior only stands in when the title has no image of its own.
  const showWarrior = meta.isError || backdropFailed;
  useEffect(() => {
    const el = figure.current;
    if (!el || !showWarrior) return;
    el.innerHTML =
      '<img src="/art/img/guerreiro.webp" alt="" width="1741" height="2400">';
    const light = cursorLight(el, {
      size: 0.56,
      rest: [0.3, 0.3],
      orbit: [0.38, 0.36, 0.1, 0.09],
    });
    const sky = lightning(bolts.current!, {
      palette: "warm",
      every: [7000, 14000],
      first: [5200, 8000],
      area: { x: [0.72, 0.94], y: [0.12, 0.34] },
      onFrame: (I: number) => el.style.setProperty("--I", String(I)),
    });
    const observer = new IntersectionObserver(
      ([entry]) => sky.setAmbient(entry.isIntersecting),
      { threshold: 0.35 },
    );
    observer.observe(el.parentElement!);
    return () => {
      observer.disconnect();
      sky.destroy();
      light.destroy();
      el.replaceChildren();
    };
  }, [showWarrior]);
  const videoId = meta.data ? playbackKey(meta.data, episode) : id;
  const sources = useQuery({
    queryKey: ["sources", type, videoId, state.addons],
    enabled: !!meta.data && (type === "movie" || !!episode),
    queryFn: () => loadSources(type, videoId),
    staleTime: 30000,
    retry: false,
  });
  const shown = (sources.data?.streams ?? [])
    .map((stream) => ({ stream, facts: streamFacts(stream) }))
    .filter(({ facts }) => !cacheOnly || facts.cached)
    .sort((a, b) =>
      sort === "size"
        ? b.facts.bytes - a.facts.bytes
        : sort === "seeders"
          ? (b.facts.seeders ?? -1) - (a.facts.seeders ?? -1)
          : b.facts.rank - a.facts.rank ||
            Number(b.facts.cached) - Number(a.facts.cached),
    );
  const addons = addonStatus(sources.data);
  const lastSourceKey = `zeus:last-source:${id}`;
  const best = sources.data
    ? pickBestSource(sources.data.streams, {
        lastKey: readStorage(lastSourceKey),
      })
    : undefined;
  const noSource = !!sources.data && !best;
  const startPlayback = useEffectEvent(() => {
    if (!autoplay || sources.isFetching) return;
    if (sources.isError) setAutoplay(false);
    if (!sources.data) return;
    setAutoplay(false);
    if (best) play(best, sources.data.streams.indexOf(best));
    else setNotice("Não há nenhuma Fonte que possa tocar no Zeus.");
  });
  useEffect(() => {
    startPlayback();
  }, [autoplay, sources.data, sources.isFetching, sources.isError]);
  useEffect(() => {
    if (!meta.data) return;
    // Drop the flag first so coming back from the player does not start again.
    const url = new URL(location.href);
    if (url.searchParams.get("play") !== "1") return;
    url.searchParams.delete("play");
    history.replaceState(history.state, "", url);
    setAutoplay(true);
  }, [meta.data]);
  const playLabel = meta.isError
    ? "Indisponível"
    : autoplay
      ? "A procurar a melhor Fonte…"
      : noSource
        ? "Sem Fontes para tocar"
        : `Reproduzir${episode ? ` T${episode.season}:E${episode.episode}` : ""}`;
  const playDisabled = !meta.data || noSource || autoplay;
  async function toggleList() {
    if (!meta.data || saving || stateLoading) return;
    setSaving(true);
    try {
      const added = library.some((item) => item.id === id);
      const item: Media = {
        id,
        type,
        name: meta.data.name,
        poster: meta.data.poster,
        background: meta.data.background,
        releaseInfo: meta.data.releaseInfo,
      };
      await save({
        library: added
          ? library.filter((item) => item.id !== id)
          : [item, ...library],
      });
      setNotice(added ? "Removido da tua lista." : "Adicionado à tua lista.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Não foi possível guardar.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function markEpisode(item: Episode) {
    if (!meta.data) return;
    const existing = progress[item.id];
    const entry: ProgressEntry = {
      id,
      type,
      name: meta.data.name,
      poster: meta.data.poster,
      position: existing?.position ?? 0,
      duration: existing?.duration ?? 0,
      season: item.season,
      episode: item.episode,
      updatedAt: new Date().toISOString(),
      completed: !existing?.completed,
    };
    try {
      await save({ progress: { ...progress, [item.id]: entry } });
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Não foi possível guardar.",
      );
    }
  }
  function play(stream: Stream, sourceIndex: number) {
    const query = new URLSearchParams({
      id,
      type,
      source: String(sourceIndex),
    });
    if (episode) {
      query.set("s", String(episode.season));
      query.set("e", String(episode.episode));
    }
    // Only a selection key travels in the URL; configured Source URLs never enter browser history.
    const key = crypto.randomUUID();
    try {
      sessionStorage.setItem(
        `zeus:play:${key}`,
        JSON.stringify({ stream, videoId, id, type, createdAt: Date.now() }),
      );
      query.set("selection", key);
    } catch {
      /* The player can request the approved sources again. */
    }
    try {
      localStorage.setItem(lastSourceKey, sourceKey(stream));
    } catch {
      /* Only a tie-breaker for the next automatic choice. */
    }
    location.href = `/leitor?${query}`;
  }
  return (
    <Page className="title-page">
      <canvas className="t-bolts" ref={bolts} aria-hidden="true" />
      <section className="t-hero">
        {meta.data && (
          <div className="z-art t-back">
            {!backdropFailed && (
              <img
                className="is-on"
                src={backdrop(meta.data)}
                alt=""
                onError={() => setBackdropFailed(true)}
              />
            )}
          </div>
        )}
        {showWarrior && (
          <div className="t-warrior" ref={figure} aria-hidden="true" />
        )}
        <div className="z-vignette" />
        <div className="t-copy">
          <h1 className="t-title">
            {meta.data ? (
              <>
                <span className="t-logo">
                  <img
                    src={
                      meta.data.logo ||
                      `https://images.metahub.space/logo/medium/${id}/img`
                    }
                    alt={meta.data.name}
                    onError={(e) => {
                      e.currentTarget.parentElement!.hidden = true;
                      (
                        e.currentTarget.parentElement!
                          .nextElementSibling as HTMLElement
                      ).hidden = false;
                    }}
                  />
                </span>
                <span hidden>{meta.data.name}</span>
              </>
            ) : meta.isPending ? (
              <span
                className="z-sk t-sk-title"
                aria-label="A abrir o título…"
              />
            ) : (
              "Título indisponível"
            )}
          </h1>
          <div className="z-meta t-meta">
            {meta.data?.imdbRating && (
              <span className="z-pill">IMDb {meta.data.imdbRating}</span>
            )}
            <span className="z-num">{meta.data?.releaseInfo}</span>
            <span>
              {type === "series" ? "Série" : mediaDuration(meta.data?.runtime)}
            </span>
            <span className="t-genres">
              {meta.data?.genres
                ?.slice(0, 3)
                .map((genre) => genreName(genre))
                .join(", ")}
            </span>
          </div>
          <p className="t-syn">{meta.data?.description}</p>
          {meta.data?.cast?.length && (
            <p className="t-cast">
              <strong>Elenco</strong> {meta.data.cast.slice(0, 4).join(", ")}
            </p>
          )}
          <div className="t-actions">
            <button
              className="z-btn z-btn--primary t-play"
              ref={playButton}
              onClick={() => setAutoplay(true)}
              disabled={playDisabled}
              aria-busy={autoplay}
            >
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M7 4.9v14.2c0 .8.9 1.3 1.6.9l11-7.1a1 1 0 0 0 0-1.8l-11-7.1C7.9 3.6 7 4.1 7 4.9z" />
              </svg>{" "}
              {playLabel}
            </button>
            {!meta.isError && (
              <a className="z-btn z-btn--ghost" href="#fontes">
                Escolher outra Fonte
              </a>
            )}
            <button
              className="z-btn z-btn--secondary"
              onClick={toggleList}
              disabled={saving || stateLoading || !meta.data}
              aria-pressed={library.some((item) => item.id === id)}
            >
              {library.some((item) => item.id === id)
                ? "✓ Na minha lista"
                : "A minha lista"}
            </button>
            {meta.data?.trailers?.[0]?.source && (
              <a
                className="z-btn z-btn--ghost"
                target="_blank"
                rel="noreferrer"
                href={`https://www.youtube.com/watch?v=${encodeURIComponent(meta.data.trailers[0].source)}`}
              >
                Trailer
              </a>
            )}
          </div>
        </div>
        {showWarrior && (
          <a
            className="t-credit"
            href="https://commons.wikimedia.org/wiki/File:Borghese_Gladiator,_Louvre_Museum,_Paris_2_October_2014.jpg"
            target="_blank"
            rel="noreferrer"
          >
            Foto: Ryan Bauman, CC BY 2.0
          </a>
        )}
      </section>
      <div className="t-body">
        {meta.isError && (
          <div role="alert" className="cinema-message">
            <p>{meta.error.message}</p>
            <button className="z-btn" onClick={() => meta.refetch()}>
              Tentar de novo
            </button>
          </div>
        )}
        {videos.length > 0 && (
          <section className="title-episodes">
            <div className="t-sec-head">
              <h2 className="z-t2">Episódios</h2>
              <div className="z-tabs" role="tablist" aria-label="Temporadas">
                {[...new Set(videos.map((item) => item.season))].map(
                  (value) => (
                    <button
                      key={value}
                      role="tab"
                      aria-selected={season === value}
                      onClick={() => setSeason(value)}
                    >
                      Temporada {value}
                    </button>
                  ),
                )}
              </div>
            </div>
            <div className="t-eps">
              {videos
                .filter((item) => item.season === season)
                .map((item) => (
                  <article
                    className={`t-ep ${episode?.id === item.id ? "is-current" : ""}`}
                    key={item.id}
                  >
                    <button
                      className="t-ep__btn"
                      onClick={() => {
                        setEpisode(item);
                        setAutoplay(true);
                      }}
                      aria-pressed={episode?.id === item.id}
                      aria-label={`Reproduzir T${item.season}:E${item.episode} ${item.name ?? item.title ?? ""}`.trim()}
                    >
                      <div className="t-ep__art">
                        {item.thumbnail && (
                          <img src={item.thumbnail} alt="" loading="lazy" />
                        )}
                        <span className="t-ep__no">E{item.episode}</span>
                        <progress
                          value={
                            progress[item.id]?.completed
                              ? 1
                              : progressRatio(progress[item.id])
                          }
                          max="1"
                          aria-label="Progresso"
                        />
                      </div>
                      <strong className="t-ep__name">
                        {item.name ?? item.title ?? `Episódio ${item.episode}`}
                      </strong>
                      <p className="t-ep__desc">{item.overview}</p>
                    </button>
                    <button
                      className="title-seen"
                      onClick={() => markEpisode(item)}
                      aria-pressed={!!progress[item.id]?.completed}
                    >
                      {progress[item.id]?.completed
                        ? "✓ Visto"
                        : "Marcar como visto"}
                    </button>
                  </article>
                ))}
            </div>
          </section>
        )}
        {!meta.isError && (
          <section className="title-sources" id="fontes">
            <div className="t-sec-head">
              <h2 className="z-t2">Fontes</h2>
              {episode && (
                <span className="t-for">
                  T{episode.season}:E{episode.episode}
                </span>
              )}
              <div className="t-tools">
                <div
                  className="z-seg"
                  role="radiogroup"
                  aria-label="Ordenar fontes por"
                >
                  {[
                    ["quality", "Qualidade"],
                    ["size", "Tamanho"],
                    [
                      "seeders",
                      "Seeders",
                      "Pessoas a partilhar o ficheiro: mais seeders costuma arrancar mais depressa.",
                    ],
                  ].map(([value, label, hint]) => (
                    <label key={value} title={hint}>
                      <input
                        type="radio"
                        name="sort"
                        value={value}
                        checked={sort === value}
                        onChange={() => setSort(value)}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <button
                  className="z-switch"
                  type="button"
                  role="switch"
                  aria-checked={cacheOnly}
                  title="Só as Fontes já guardadas no teu serviço Debrid, que arrancam logo."
                  onClick={() => setCacheOnly(!cacheOnly)}
                >
                  Só em cache
                </button>
              </div>
            </div>
            <div className="t-addons">
              <div className="t-addons__row">
                <p className="t-addons__status z-num" role="status">
                  {sources.isFetching
                    ? "A perguntar aos Add-ons…"
                    : `${shown.length} ${shown.length === 1 ? "Fonte disponível" : "Fontes disponíveis"}${
                        addons.responded < addons.total
                          ? ` · ${addons.responded} de ${addons.total} Add-ons responderam`
                          : ""
                      }`}
                </p>
                {!sources.isFetching && (
                  <ul className="t-pips">
                    {addons.pips.map((pip) => (
                      <li
                        className="t-pip"
                        data-state={pip.state}
                        key={pip.name}
                        title={pip.error}
                      >
                        {pip.name}
                        {pip.state === "fail" && (
                          <button
                            className="t-pip__retry"
                            onClick={() => sources.refetch()}
                            aria-label={`Tentar de novo: ${pip.name}`}
                          >
                            Tentar de novo
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="t-bar">
                <i
                  style={{
                    transform: `scaleX(${sources.isFetching ? 0.15 : 1})`,
                  }}
                />
              </div>
            </div>
            {sources.isError && (
              <div className="cinema-message" role="alert">
                <p>{sources.error.message}</p>
                <button className="z-btn" onClick={() => sources.refetch()}>
                  Tentar de novo
                </button>
              </div>
            )}
            {!sources.isFetching && !sources.isError && shown.length === 0 && (
              <div className="cinema-message">
                <h3>Nenhuma Fonte disponível</h3>
                <p>
                  {cacheOnly
                    ? "Retira o filtro «Só em cache» para ver as restantes Fontes."
                    : "Instala um Add-on aprovado que forneça Fontes, ou tenta outro título."}
                </p>
                <a className="z-btn z-btn--secondary" href="/addons">
                  Gerir Add-ons
                </a>
              </div>
            )}
            <ol className="t-srcs">
              {shown.map(({ stream, facts }, index) => {
                const rowKey = `${stream.name}:${stream.infoHash ?? stream.url}:${index}`;
                const raw =
                  stream.title ||
                  stream.description ||
                  stream.behaviorHints?.filename ||
                  stream.name;
                return (
                  <li key={rowKey} className="t-src-item">
                    <SourceAction
                      externalUrl={stream.externalUrl}
                      onPlay={() =>
                        play(
                          stream,
                          (sources.data?.streams ?? []).indexOf(stream),
                        )
                      }
                    >
                      <span className="t-q">
                        {facts.quality ||
                          (stream.externalUrl ? "Site" : "Vídeo")}
                        <small>
                          {stream.addonName ||
                            stream.addon ||
                            stream.name ||
                            "Add-on"}
                        </small>
                      </span>
                      <span className="t-details">
                        <span className="t-chips">
                          {[
                            facts.hdr,
                            facts.codec,
                            facts.size,
                            facts.seeders !== undefined
                              ? `${facts.seeders} seeders`
                              : "",
                            facts.cached ? "Em cache" : "",
                            stream.externalUrl ? "Abre fora do Zeus ↗" : "",
                          ]
                            .filter(Boolean)
                            .map((chip) => (
                              <span className="z-tag" key={chip}>
                                {chip}
                              </span>
                            ))}
                        </span>
                      </span>
                      <span className="t-src__end">
                        <span className="t-go">
                          {stream.externalUrl ? (
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M7 17L17 7M9 7h8v8" />
                            </svg>
                          ) : (
                            <svg
                              viewBox="0 0 24 24"
                              fill="currentColor"
                              aria-hidden="true"
                            >
                              <path d="M7 4.9v14.2c0 .8.9 1.3 1.6.9l11-7.1a1 1 0 0 0 0-1.8l-11-7.1C7.9 3.6 7 4.1 7 4.9z" />
                            </svg>
                          )}
                        </span>
                      </span>
                    </SourceAction>
                    {raw && (
                      <button
                        className="t-src__more"
                        aria-expanded={rawOpen === rowKey}
                        aria-label="Ver o nome do ficheiro"
                        onClick={() =>
                          setRawOpen(rawOpen === rowKey ? undefined : rowKey)
                        }
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M6 9.5l6 6 6-6" />
                        </svg>
                      </button>
                    )}
                    {rawOpen === rowKey && <p className="t-raw">{raw}</p>}
                  </li>
                );
              })}
            </ol>
          </section>
        )}
        <p role="status">{notice}</p>
      </div>

      <div className="t-dock" data-off={!dock ? "" : undefined}>
        <span className="t-dock__t">
          {meta.data?.name}
          {episode && (
            <small>
              T{episode.season}:E{episode.episode}
            </small>
          )}
        </span>
        <button
          className="z-btn z-btn--primary z-btn--sm"
          onClick={() => setAutoplay(true)}
          disabled={playDisabled}
        >
          {autoplay ? "A procurar…" : "Reproduzir"}
        </button>
      </div>
    </Page>
  );
}

function readStorage(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function mediaDuration(value?: string) {
  const n = parseInt(value || "");
  return n ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ""}` : value;
}
