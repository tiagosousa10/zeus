import { availableNextEpisode, orderedEpisodes } from "../models/episodes";
import { useCinemaSource } from "../hooks/use-cinema-source";
import { useCinemaProgress } from "../hooks/use-cinema-progress";
import { useCinemaMedia, preferredTrack } from "../hooks/use-cinema-media";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { loadSubtitles, motorStatistics } from "../services/player";
import { useMemberState } from "../../../shared/hooks/session";
import { metadata } from "../services/catalog";
import { progressRatio, type ProgressEntry } from "../models/media";
import type { MotorStats } from "../models/playback";
import {
  PlayerChrome,
  PlayerError,
  PlayerLoading,
  UpNext,
} from "../../../shared/player/PlayerChrome";
import { Icon } from "../../../shared/player/icons";
import { playerSettings } from "../../../shared/player/models";
import { usePlayer } from "../../../shared/player/usePlayer";
import { useTracks, type Track } from "../../../shared/player/useTracks";
import "../styles/cinema.css";

export default function Player() {
  const params = new URLSearchParams(location.search);
  const id = params.get("id") ?? "",
    type = params.get("type") === "series" ? "series" : "movie";
  const season = Number(params.get("s")) || undefined,
    episode = Number(params.get("e")) || undefined;
  const videoId =
    type === "series" && season && episode ? `${id}:${season}:${episode}` : id;
  const back = `/titulo?${new URLSearchParams({ id, type, ...(season ? { s: String(season), e: String(episode) } : {}) })}`;
  const { state, save, loading: stateLoading } = useMemberState();
  const progress = state.progress as Record<string, ProgressEntry>;
  const settings = playerSettings(state.preferences);
  const meta = useQuery({
    queryKey: ["meta", type, id],
    queryFn: ({ signal }) => metadata(type, id, signal),
    staleTime: 300000,
  });
  const addonSubtitles = useQuery({
    queryKey: ["subtitles", type, videoId],
    queryFn: ({ signal }) => loadSubtitles(videoId, type, signal),
    staleTime: 600000,
  });
  const video = useRef<HTMLVideoElement>(null),
    host = useRef<HTMLDivElement>(null);
  const [waiting, setWaiting] = useState(false);
  const [ended, setEnded] = useState(false),
    [countdown, setCountdown] = useState<number | null>(null);
  const [cancelNext, setCancelNext] = useState(false);
  const [stats, setStats] = useState<MotorStats>();
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [episodeSeason, setEpisodeSeason] = useState(season || 1);
  const autoplayDone = useRef(false);
  // The progress hook needs a stable callback; the player is created later.
  const flash = useRef<(message: string) => void>(() => {});
  const reportError = useCallback(
    (message: string) => flash.current(message),
    [],
  );
  const { persist, persistIfDue, restorePosition, resetResume } =
    useCinemaProgress({
      video,
      id,
      type,
      videoId,
      season,
      episode,
      progress,
      save,
      meta: meta.data,
      onError: reportError,
    });
  const { source, mediaURL, error, setError, status, retrySource } =
    useCinemaSource({
      id,
      type,
      videoId,
      selection: params.get("selection"),
      sourceIndex: params.get("source"),
      onReset: () => {
        setEnded(false);
        setCancelNext(false);
        setCountdown(null);
        resetResume();
        autoplayDone.current = false;
      },
    });
  const hls = useCinemaMedia({
    video,
    mediaURL,
    stateLoading,
    preferences: state.preferences,
    setError,
    setWaiting,
  });
  // A API devolve ligações assinadas para o seu proxy, que converte SRT em WebVTT.
  const subtitleFiles = useMemo(
    () =>
      [
        ...(source?.subtitles ?? []),
        ...(addonSubtitles.data?.subtitles ?? []),
      ].filter((track) => track.url.startsWith("/api/subtitles/file?")),
    [source?.subtitles, addonSubtitles.data?.subtitles],
  );
  const preferences = state.preferences;
  const preferSub = useCallback(
    (subs: Track[]) => {
      if (preferences.subtitles === false) return -1;
      const languages = Array.isArray(preferences.subtitleLanguages)
        ? preferences.subtitleLanguages.map(String)
        : [String(preferences.language || "pt-PT")];
      return preferredTrack(
        subs.map((track) => ({ language: track.lang ?? "" })),
        languages,
        -1,
      );
    },
    [
      preferences.subtitles,
      preferences.subtitleLanguages,
      preferences.language,
    ],
  );
  const tracks = useTracks({
    video,
    hls,
    contentKey: `${type}:${videoId}`,
    preferSub,
  });
  const episodes = useMemo(
    () => orderedEpisodes(meta.data?.videos ?? []),
    [meta.data?.videos],
  );
  const nextEpisode = availableNextEpisode(episodes, season, episode);
  const nextParams = nextEpisode
    ? new URLSearchParams({
        id,
        type: "series",
        s: String(nextEpisode.season),
        e: String(nextEpisode.episode),
      }).toString()
    : null;
  const player = usePlayer({
    video,
    host,
    settings,
    tracks,
    onBack: () => {
      if (episodesOpen) setEpisodesOpen(false);
      else location.assign(back);
    },
    onNext: nextParams
      ? () => location.assign(`/leitor?${nextParams}`)
      : undefined,
    media: meta.data
      ? {
          title: season
            ? `${meta.data.name} · T${season}:E${episode}`
            : meta.data.name,
          artwork: meta.data.poster,
        }
      : undefined,
  });

  flash.current = player.flash;

  useEffect(() => {
    if (player.menu !== "info" || !source?.infoHash) return;
    const infoHash = source.infoHash;
    let alive = true;
    const update = () =>
      motorStatistics(infoHash)
        .then((result) => {
          if (alive) setStats(result);
        })
        .catch(() => {
          if (alive) setStats(undefined);
        });
    void update();
    const timer = setInterval(update, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [player.menu, source?.infoHash]);

  const autoplay =
    preferences.autoplay === true &&
    settings.upNextSeconds > 0 &&
    player.sleep !== "end";
  useEffect(() => {
    if (!ended || !nextParams || !autoplay || cancelNext) {
      setCountdown(null);
      return;
    }
    let remaining = settings.upNextSeconds;
    setCountdown(remaining);
    const timer = setInterval(() => {
      remaining -= 1;
      setCountdown(remaining);
      if (remaining <= 0) {
        clearInterval(timer);
        location.href = `/leitor?${nextParams}`;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [ended, nextParams, autoplay, cancelNext, settings.upNextSeconds]);

  const subtitleStyle = {
    "--subtitle-size":
      preferences.subtitleSize === "large"
        ? "140%"
        : preferences.subtitleSize === "small"
          ? "80%"
          : "100%",
    "--subtitle-color":
      preferences.subtitleColor === "#ffe45c" ? "#ffe45c" : "#ffffff",
    "--subtitle-bg":
      preferences.subtitleBackground === "caixa"
        ? "rgba(0,0,0,.8)"
        : "transparent",
    "--subtitle-shadow":
      (preferences.subtitleBackground || "sombra") === "sombra"
        ? "0 2px 3px #000, 0 0 4px #000"
        : "none",
  } as React.CSSProperties;
  const showNext =
    !!nextEpisode &&
    (ended || (player.duration > 0 && player.duration - player.current < 30));

  return (
    <main className="cinema-player">
      <PlayerChrome
        player={player}
        tracks={tracks}
        host={host}
        video={video}
        style={subtitleStyle}
        title={meta.data?.name ?? "Leitor"}
        subtitle={
          season
            ? `T${season} · E${episode}`
            : [
                meta.data?.releaseInfo,
                meta.data?.genres?.[0],
                meta.data?.runtime,
              ]
                .filter(Boolean)
                .join(" · ") || "Cinema"
        }
        onBack={() => location.assign(back)}
        backLabel="Voltar ao título"
        actions={
          episodes.length > 0 && (
            <>
              <button
                className={`zp-ib ${episodesOpen ? "is-on" : ""}`}
                aria-label="Episódios"
                title="Episódios"
                aria-expanded={episodesOpen}
                onClick={() => setEpisodesOpen((open) => !open)}
              >
                <Icon name="episodes" />
              </button>
              {nextParams && (
                <a
                  className="zp-ib"
                  aria-label="Próximo episódio"
                  title="Próximo episódio (N)"
                  href={`/leitor?${nextParams}`}
                >
                  <Icon name="next" />
                </a>
              )}
            </>
          )
        }
        info={[
          ["Fonte", source?.infoHash ? "Motor local" : "Ligação directa"],
          ...(source?.infoHash
            ? ([
                ["Peers", String(stats?.numPeers ?? "—")],
                [
                  "Descarga",
                  stats?.downloadSpeed !== undefined
                    ? `${(stats.downloadSpeed / 1048576).toFixed(1)} MB/s`
                    : "—",
                ],
              ] as [string, string][])
            : []),
        ]}
        status={
          error ? (
            <PlayerError message={error} onRetry={retrySource}>
              <a className="zp-pill" href={back}>
                Escolher outra Fonte
              </a>
            </PlayerError>
          ) : (
            (status || waiting) && (
              <PlayerLoading label={status || "A carregar vídeo…"} />
            )
          )
        }
        aside={
          <>
            {showNext && nextEpisode && (
              <UpNext
                thumbnail={nextEpisode.thumbnail}
                label={`T${nextEpisode.season} · E${nextEpisode.episode}`}
                title={
                  nextEpisode.name || nextEpisode.title || "Próximo episódio"
                }
                remaining={countdown}
                total={settings.upNextSeconds}
                playHref={`/leitor?${nextParams}`}
                onCancel={() => setCancelNext(true)}
                onResume={
                  cancelNext && ended && autoplay
                    ? () => setCancelNext(false)
                    : undefined
                }
              >
                <a className="zp-upnext__alt" href={`/titulo?${nextParams}`}>
                  Escolher Fonte do próximo episódio →
                </a>
              </UpNext>
            )}
            {episodesOpen && (
              <section className="zp-side zp-ui" aria-label="Episódios">
                <header className="zp-side__head">
                  <h2>Episódios</h2>
                  <button
                    className="zp-ib zp-ib--sm"
                    aria-label="Fechar episódios"
                    onClick={() => setEpisodesOpen(false)}
                  >
                    <Icon name="close" />
                  </button>
                </header>
                <div
                  className="zp-chips"
                  role="tablist"
                  aria-label="Temporadas"
                >
                  {[...new Set(episodes.map((item) => item.season))].map(
                    (value) => (
                      <button
                        key={value}
                        role="tab"
                        aria-selected={episodeSeason === value}
                        onClick={() => setEpisodeSeason(value)}
                      >
                        Temporada {value}
                      </button>
                    ),
                  )}
                </div>
                <ol className="zp-eps">
                  {episodes
                    .filter((item) => item.season === episodeSeason)
                    .map((item) => (
                      <li key={item.id}>
                        <a
                          href={`/titulo?id=${id}&type=series&s=${item.season}&e=${item.episode}`}
                          aria-current={
                            item.id === videoId ? "true" : undefined
                          }
                        >
                          <span className="zp-eps__art">
                            {item.thumbnail && (
                              <img src={item.thumbnail} alt="" loading="lazy" />
                            )}
                            <i
                              style={{
                                transform: `scaleX(${progressRatio(progress[item.id])})`,
                              }}
                            />
                          </span>
                          <span>
                            <b>{item.name ?? item.title ?? "Episódio"}</b>
                            <small>
                              T{item.season}:E{item.episode}
                            </small>
                          </span>
                        </a>
                      </li>
                    ))}
                </ol>
              </section>
            )}
          </>
        }
      >
        <video
          ref={video}
          playsInline
          preload="auto"
          onPlay={() => {
            setEnded(false);
            setCancelNext(false);
            setWaiting(false);
          }}
          onPause={() => persist()}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => {
            setWaiting(false);
            setError("");
          }}
          onError={() => {
            if (mediaURL) {
              setWaiting(false);
              setError(
                "O browser não conseguiu reproduzir esta Fonte. O formato pode não ser suportado ou a ligação foi interrompida.",
              );
            }
          }}
          onLoadedMetadata={() => restorePosition()}
          onCanPlay={() => {
            setWaiting(false);
            if (!autoplayDone.current) {
              autoplayDone.current = true;
              player.play();
            }
          }}
          onTimeUpdate={() => {
            if (!video.current!.ended) setEnded(false);
            persistIfDue();
          }}
          onEnded={() => {
            persist();
            setEnded(true);
          }}
        >
          {subtitleFiles.map((track) => (
            <track
              key={track.id}
              src={track.url}
              kind="subtitles"
              srcLang={track.lang}
              label={
                track.addonName
                  ? `${track.lang} · ${track.addonName}`
                  : track.lang
              }
            />
          ))}
        </video>
      </PlayerChrome>
    </main>
  );
}
