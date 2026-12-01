import { PlaybackRecovery } from "../models/recovery";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import type Hls from "hls.js";
import { useTV } from "../hooks/state";
import { Modal, hasOpenModal, lockDocumentScroll } from "../components/ui";
import { tvAPI } from "../services/data";
import type { TVChannel } from "../models/types";
import {
  playbackDuration,
  playbackPosition,
  progressKey,
  serializeStart,
  type PlaybackSession,
} from "../models/playback-helpers";
import { useMemberState } from "../../../shared/hooks/session";
import {
  PlayerChrome,
  PlayerError,
  PlayerLoading,
  type Corner,
} from "../../../shared/player/PlayerChrome";
import { Icon } from "../../../shared/player/icons";
import {
  channelFromDigits,
  playerSettings,
} from "../../../shared/player/models";
import { readStored, writeStored } from "../../../shared/player/storage";
import { usePlayer } from "../../../shared/player/usePlayer";
import { useTracks } from "../../../shared/player/useTracks";

const CORNER_KEY = "zeus.player.miniCorner";
const clock = (value: number) =>
  new Date(value).toLocaleTimeString("pt-PT", {
    hour: "2-digit",
    minute: "2-digit",
  });

export default function Playback() {
  const tv = useTV(),
    target = tv.target!;
  // Lives outside the keyed view, which remounts on every zap.
  const opener = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    const restore = opener;
    // After the view has released the page (inert, scroll lock).
    return () => {
      setTimeout(() => restore.current?.focus({ preventScroll: true }));
    };
  }, []);
  return (
    <PlaybackView key={`${tv.listId}:${progressKey(target)}`} opener={opener} />
  );
}
function PlaybackView({
  opener,
}: {
  opener: React.RefObject<HTMLElement | null>;
}) {
  const tv = useTV(),
    listId = tv.listId,
    video = useRef<HTMLVideoElement>(null),
    root = useRef<HTMLDivElement>(null),
    hls = useRef<Hls | null>(null),
    requestLifetime = useRef<AbortController | null>(null);
  const { state: member } = useMemberState();
  const settings = playerSettings(member.preferences);
  // Playback is keyed by list and content; a preference save must not reopen its lease.
  const [target] = useState(() => tv.target!);
  const resumePosition = useEffectEvent(
    () => target.start ?? tv.prefs.progress[progressKey(target)]?.position ?? 0,
  );
  const [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [compatibility, setCompatibility] = useState(false),
    [loading, setLoading] = useState(true),
    [retrying, setRetrying] = useState(0),
    [channelsOpen, setChannelsOpen] = useState(false),
    [guideOpen, setGuideOpen] = useState(false),
    [needsStart, setNeedsStart] = useState(false),
    [page, setPage] = useState<number | null>(null),
    [position, setPosition] = useState(0),
    [digits, setDigits] = useState(""),
    [mini, setMini] = useState(false),
    [corner, setCorner] = useState<Corner>(() =>
      readStored<Corner>(CORNER_KEY, "br"),
    ),
    [duration, setDuration] = useState(
      tv.prefs.progress[progressKey(target)]?.duration ?? 0,
    );
  const session = useRef<PlaybackSession | null>(null),
    base = useRef(0),
    total = useRef(duration),
    saveRef = useRef<(element?: HTMLVideoElement | null) => void>(() => {});
  const failure = useRef<() => void>(() => {});
  const [recovery] = useState(
    () => new PlaybackRecovery(() => setAttempt((x) => x + 1)),
  );
  useEffect(() => () => recovery.dispose(), [recovery]);
  const isLive = target.section === "live";
  const tracks = useTracks({
    video,
    hls,
    contentKey: `${listId}:${progressKey(target)}`,
  });
  const dock = useQuery({
    queryKey: [
      "tv",
      listId,
      "dock",
      target.categoryId,
      target.id,
      page,
      tv.visibility,
    ],
    enabled: isLive && !!target.categoryId,
    queryFn: ({ signal }) =>
      tvAPI.page<TVChannel>(
        listId,
        "live",
        target.categoryId!,
        page ?? 0,
        signal,
        page === null ? { anchor: target.id } : {},
      ),
  });
  const now = useQuery({
    queryKey: ["tv", listId, "channel-guide", target.id, tv.visibility],
    enabled: isLive,
    queryFn: ({ signal }) => {
      const from = Date.now() - 3600000;
      return tvAPI.channelGuide(
        listId,
        target.id,
        from,
        from + 86400000,
        signal,
      );
    },
    refetchInterval: 60000,
  });
  const metadata = useQuery({
    queryKey: ["tv", listId, "play-metadata", target.section, target.id],
    enabled: !isLive,
    queryFn: ({ signal }) =>
      tvAPI.details(listId, target.section, target.id, signal),
  });
  useEffect(() => {
    const d = metadata.data;
    if (!d) return;
    const min =
      "seasons" in d
        ? d.seasons
            .flatMap((s) => s.episodes)
            .find((e) => e.id === target.episodeId)?.durationMin
        : d.durationMin;
    if (min && min > 0) {
      total.current = min * 60;
      setDuration(min * 60);
    }
  }, [metadata.data, target.episodeId]);
  saveRef.current = (element = video.current) => {
    const v = element;
    if (!v || (!isLive && v.readyState === 0)) return;
    const p = playbackPosition(v.currentTime, base.current);
    if (isLive) {
      void tv
        .updatePrefs((old) => ({ ...old, lastChannel: target.id }))
        .catch(() => {});
      return;
    }
    const d = playbackDuration(
      v.duration,
      total.current,
      base.current,
      session.current?.remux,
    );
    void tv
      .updatePrefs((old) => ({
        ...old,
        progress: {
          ...old.progress,
          [progressKey(target)]: {
            position: p,
            duration: d,
            updatedAt: Date.now(),
          },
        },
      }))
      .catch(() => {});
  };
  const stopToken = (s: PlaybackSession) => tvAPI.stop(s.token).catch(() => {});
  useEffect(() => {
    let disposed = false,
      destroy = () => {};
    setError("");
    setLoading(true);
    setNeedsStart(false);
    const v = video.current!;
    const startController = new AbortController();
    requestLifetime.current = startController;
    let watchdog: ReturnType<typeof setTimeout>;
    let failed = false;
    const fail = () => {
      if (disposed || failed) return;
      failed = true;
      const useCompatibility =
        isLive && !compatibility && session.current?.compatibilityAvailable;
      startController.abort();
      clearTimeout(watchdog);
      setLoading(false);
      destroy();
      destroy = () => {};
      v.pause();
      v.removeAttribute("src");
      v.load();
      if (session.current) {
        const old = session.current;
        session.current = null;
        void serializeStart(() => stopToken(old));
      }
      if (useCompatibility) {
        setRetrying(0);
        setError("");
        setLoading(true);
        setCompatibility(true);
      } else if (isLive && recovery.fail()) {
        setRetrying(recovery.count);
        setError("");
      } else {
        setRetrying(0);
        setError(
          isLive
            ? "O canal não respondeu após cinco novas tentativas. Escolhe outro canal ou tenta novamente."
            : "Não foi possível reproduzir. Tenta de novo.",
        );
      }
    };
    failure.current = fail;
    const waiting = () => {
      if (disposed || failed) return;
      setLoading(true);
      clearTimeout(watchdog);
      watchdog = setTimeout(fail, 20000);
    };
    const playing = () => {
      if (disposed || failed) return;
      clearTimeout(watchdog);
      recovery.playing();
      setLoading(false);
      setRetrying(0);
      setError("");
    };
    let lastTime = -1;
    const progress = () => {
      if (v.currentTime > lastTime && !v.paused) {
        lastTime = v.currentTime;
        playing();
      }
    };
    const pause = () => clearTimeout(watchdog);
    v.addEventListener("waiting", waiting);
    v.addEventListener("playing", playing);
    v.addEventListener("pause", pause);
    v.addEventListener("stalled", waiting);
    v.addEventListener("timeupdate", progress);
    watchdog = setTimeout(fail, isLive ? 15000 : 25000);
    void serializeStart(async () => {
      if (disposed) return;
      const s = await tvAPI.start(listId, target, startController.signal, {
        compatibility,
      });
      if (disposed || failed) {
        await stopToken(s);
        return;
      }
      session.current = s;
      if (!s.url.startsWith("/api/iptv/play/"))
        throw new Error("Endereço de reprodução inválido.");
      const start = isLive ? 0 : resumePosition();
      base.current = s.remux ? start : 0;
      const url = s.url + (s.remux && start ? `?t=${start}` : "");
      if (s.type === "hls") {
        const { default: Hls } = await import("hls.js");
        if (disposed || failed) return;
        // Electron advertises native HLS as "maybe" even for channels it cannot decode.
        // Use MSE when available and retain native HLS for browsers without it.
        if (!Hls.isSupported()) {
          v.src = url;
        } else {
          const h = new Hls();
          hls.current = h;
          destroy = () => {
            hls.current = null;
            h.destroy();
          };
          h.on(Hls.Events.ERROR, (_, d) => {
            if (d.fatal && !disposed) fail();
          });
          h.loadSource(url);
          h.attachMedia(v);
        }
      } else if (s.type === "mpegts") {
        const { default: m } = await import("mpegts.js");
        if (disposed || failed) return;
        if (!m.isSupported())
          throw new Error("Este navegador não suporta este canal.");
        const p = m.createPlayer({ type: "mpegts", isLive: true, url });
        destroy = () => {
          p.unload();
          p.detachMediaElement();
          p.destroy();
        };
        p.on(m.Events.ERROR, () => {
          if (!disposed) fail();
        });
        p.attachMediaElement(v);
        p.load();
      } else v.src = url;
      if (!s.remux && !isLive && start)
        v.addEventListener(
          "loadedmetadata",
          () => {
            if (!disposed) v.currentTime = start;
          },
          { once: true },
        );
      void v.play().catch((reason: unknown) => {
        if (
          !disposed &&
          reason instanceof DOMException &&
          reason.name === "NotAllowedError"
        ) {
          clearTimeout(watchdog);
          setLoading(false);
          setNeedsStart(true);
        }
      });
    }).catch(() => {
      if (!disposed) fail();
    });
    const interval = setInterval(() => saveRef.current(), 10000);
    const leavePage = () => {
      saveRef.current();
      if (session.current) void stopToken(session.current);
    };
    window.addEventListener("pagehide", leavePage);
    return () => {
      saveRef.current(v);
      disposed = true;
      startController.abort();
      clearInterval(interval);
      clearTimeout(watchdog);
      v.removeEventListener("waiting", waiting);
      v.removeEventListener("playing", playing);
      v.removeEventListener("pause", pause);
      v.removeEventListener("stalled", waiting);
      v.removeEventListener("timeupdate", progress);
      window.removeEventListener("pagehide", leavePage);
      destroy();
      v.pause();
      v.removeAttribute("src");
      v.load();
      if (session.current) {
        const old = session.current;
        void serializeStart(() => stopToken(old));
        session.current = null;
      }
    };
  }, [listId, attempt, compatibility, isLive, recovery, target]);

  const playChannel = (channel: TVChannel) =>
    tv.play({
      section: "live",
      id: channel.id,
      title: channel.name,
      categoryId: channel.categoryId,
    });
  const change = async (delta: number) => {
    const current = dock.data;
    if (!current) return;
    let channels = current.items;
    let index = channels.findIndex((c) => c.id === target.id) + delta;
    if (index < 0 || index >= channels.length) {
      const pages = Math.ceil(current.total / 48);
      const nextPage = (current.page + delta + pages) % pages;
      try {
        const adjacent = await tvAPI.page<TVChannel>(
          listId,
          "live",
          target.categoryId!,
          nextPage,
          requestLifetime.current?.signal,
        );
        // This view may have been replaced while fetching the adjacent page.
        if (!video.current) return;
        channels = adjacent.items;
        index = delta > 0 ? 0 : channels.length - 1;
      } catch {
        if (requestLifetime.current?.signal.aborted || !video.current) return;
        setError("Não foi possível mudar de canal. Tenta de novo.");
        return;
      }
    }
    const channel = channels[index];
    if (channel) playChannel(channel);
  };

  // Typed digits wait 1.5 s for more before jumping to that channel.
  useEffect(() => {
    if (!digits) return;
    const timer = setTimeout(() => {
      const channels = dock.data?.items ?? [];
      const index = channelFromDigits(digits, channels);
      setDigits("");
      if (index >= 0 && channels[index].id !== target.id)
        playChannel(channels[index]);
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits]);

  const seek = (time: number) => {
    const v = video.current,
      s = session.current;
    if (!v || !s) return;
    if (s.remux) {
      v.pause();
      base.current = time;
      v.src = s.url + `?t=${time}`;
      v.load();
      void v.play().catch(() => {});
    } else v.currentTime = time;
    setPosition(time);
  };
  // The full player covers the page; the mini player gives it back.
  useEffect(() => {
    if (mini) {
      opener.current?.focus({ preventScroll: true });
      return;
    }
    const page = document.querySelector(".tv-app");
    const unlock = lockDocumentScroll();
    page?.setAttribute("inert", "");
    return () => {
      unlock();
      page?.removeAttribute("inert");
    };
  }, [mini, opener]);
  // Playing the same content again from the page reopens the full player.
  useEffect(() => {
    if (!tv.target || tv.target === target) return;
    opener.current = document.activeElement as HTMLElement | null;
    setMini(false);
  }, [tv.target, target, opener]);
  const minimize = useCallback(() => {
    if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
    if (settings.miniPlayer) setMini(true);
    else tv.stop();
  }, [settings.miniPlayer, tv]);

  const programme = now.data?.find(
      (p) => p.start <= Date.now() && p.stop > Date.now(),
    ),
    nextProgramme = now.data?.find((p) => p.start > Date.now());
  const logo = isLive
    ? dock.data?.items.find((c) => c.id === target.id)?.logo
    : undefined;
  const player = usePlayer({
    video,
    host: root,
    settings,
    tracks,
    live: isLive,
    keysEnabled: () => !mini && !hasOpenModal(),
    seekTo: seek,
    timeline: isLive ? undefined : { current: position, duration },
    onChannel: (delta) => void change(delta),
    onDigits: (digit) => setDigits((old) => (old + digit).slice(-4)),
    onChannels: () => setChannelsOpen((open) => !open),
    onBack: () => {
      if (channelsOpen) setChannelsOpen(false);
      else minimize();
    },
    media: {
      title: target.title || "Zeus TV",
      artist: programme?.title,
      artwork: logo,
    },
  });
  const typedChannel = digits
    ? dock.data?.items[channelFromDigits(digits, dock.data?.items ?? [])]
    : undefined;
  const programmeLine = isLive
    ? [
        programme &&
          `${programme.title} · ${clock(programme.start)}–${clock(programme.stop)}`,
        nextProgramme && `A seguir: ${nextProgramme.title}`,
        !programme &&
          (now.isPending
            ? "A carregar guia…"
            : now.error
              ? "Guia indisponível"
              : "Sem guia"),
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  // Rendered outside .tv-app so the module's global button styles do not leak in.
  return (
    <>
      {createPortal(
        <PlayerChrome
          player={player}
          tracks={tracks}
          host={root}
          video={video}
          tv
          className="tv-player"
          title={target.title || "Reprodução"}
          subtitle={programmeLine}
          leading={
            isLive && (
              <span className="zp-logo" aria-hidden="true">
                {logo ? (
                  <img src={logo} alt="" />
                ) : (
                  (target.title || "TV").slice(0, 2).toUpperCase()
                )}
              </span>
            )
          }
          badges={
            isLive && <span className="zp-badge zp-badge--live">Em direto</span>
          }
          onBack={minimize}
          backLabel="Voltar (continua a tocar)"
          onClose={tv.stop}
          programme={isLive ? (programme ?? null) : undefined}
          mini={
            mini
              ? {
                  corner,
                  onCorner: (value) => {
                    setCorner(value);
                    writeStored(CORNER_KEY, value);
                  },
                  onExpand: () => setMini(false),
                  onClose: tv.stop,
                }
              : undefined
          }
          actions={
            isLive && (
              <>
                <button
                  className="zp-ib"
                  aria-label="Guia do canal"
                  title="Guia do canal"
                  onClick={() => setGuideOpen(true)}
                >
                  <Icon name="clock" />
                </button>
                <button
                  className={`zp-ib ${channelsOpen ? "is-on" : ""}`}
                  aria-label="Canais"
                  title="Canais (Enter)"
                  aria-expanded={channelsOpen}
                  aria-controls="tv-player-channels"
                  onClick={() => setChannelsOpen((open) => !open)}
                >
                  <Icon name="list" />
                </button>
              </>
            )
          }
          info={() => [
            [
              "Origem",
              session.current
                ? `Zeus · ${session.current.type === "hls" ? "HLS" : session.current.type === "mpegts" ? "MPEG-TS" : "MP4"}`
                : "—",
            ],
            [
              "Conversão",
              session.current?.remux || compatibility
                ? "Compatível"
                : "Directa",
            ],
          ]}
          status={
            error ? (
              <PlayerError
                className="tv-player-error"
                message={error}
                onRetry={() => {
                  recovery.reset();
                  setRetrying(0);
                  setAttempt((x) => x + 1);
                }}
              />
            ) : needsStart ? (
              <div className="zp-center">
                <button
                  className="zp-pill zp-pill--primary"
                  onClick={() => player.play()}
                >
                  Iniciar emissão
                </button>
              </div>
            ) : (
              (loading || retrying > 0) && (
                <PlayerLoading
                  label={
                    retrying
                      ? `A religar… ${retrying}/${recovery.attempts}`
                      : compatibility
                        ? "A preparar vídeo compatível…"
                        : "A ligar ao vídeo…"
                  }
                />
              )
            )
          }
          aside={
            <>
              {digits && (
                <div className="zp-number" aria-live="polite">
                  {digits}
                  <small>
                    {typedChannel ? typedChannel.name : "Sem canal"}
                  </small>
                </div>
              )}
              {isLive && channelsOpen && (
                <section
                  id="tv-player-channels"
                  className="zp-side zp-ui tv-channel-dock"
                  aria-label="Canais"
                >
                  <header className="zp-side__head">
                    <h2>Canais</h2>
                    <button
                      className="zp-ib zp-ib--sm"
                      aria-label="Fechar canais"
                      onClick={() => setChannelsOpen(false)}
                    >
                      <Icon name="close" />
                    </button>
                  </header>
                  <ol className="zp-channels">
                    {dock.data?.items.map((c, index) => (
                      <li key={c.id}>
                        <button
                          aria-pressed={c.id === target.id}
                          onClick={() => playChannel(c)}
                        >
                          <span className="zp-channels__n">
                            {c.number ??
                              (dock.data?.page ?? 0) * 48 + index + 1}
                          </span>
                          <span className="zp-logo">
                            {c.logo ? (
                              <img src={c.logo} alt="" />
                            ) : (
                              c.name.slice(0, 2).toUpperCase()
                            )}
                          </span>
                          <strong>{c.name}</strong>
                        </button>
                      </li>
                    ))}
                  </ol>
                  {dock.data && dock.data.total > 48 && (
                    <div className="zp-row zp-channels__pages">
                      <button
                        className="zp-pill"
                        disabled={!dock.data?.page}
                        onClick={() => setPage((dock.data?.page ?? 0) - 1)}
                      >
                        Anteriores
                      </button>
                      <button
                        className="zp-pill"
                        disabled={(dock.data.page + 1) * 48 >= dock.data.total}
                        onClick={() => setPage((dock.data?.page ?? 0) + 1)}
                      >
                        Mais canais
                      </button>
                    </div>
                  )}
                </section>
              )}
            </>
          }
        >
          <video
            ref={video}
            autoPlay
            playsInline
            tabIndex={-1}
            onPlay={() => setNeedsStart(false)}
            onPause={() => saveRef.current()}
            onError={() => failure.current()}
            onTimeUpdate={() => {
              const v = video.current!;
              setPosition(playbackPosition(v.currentTime, base.current));
              const d = playbackDuration(
                v.duration,
                total.current,
                base.current,
                session.current?.remux,
              );
              total.current = d;
              setDuration(d);
            }}
          />
        </PlayerChrome>,
        document.body,
      )}
      {guideOpen && (
        <Modal
          title={`Guia · ${target.title || "Canal"}`}
          onClose={() => setGuideOpen(false)}
        >
          {now.isPending ? (
            <p role="status">A carregar guia…</p>
          ) : now.error ? (
            <>
              <p role="alert">Não foi possível carregar o guia.</p>
              <button onClick={() => void now.refetch()}>Tentar de novo</button>
            </>
          ) : !now.data?.length ? (
            <p>Sem programação disponível.</p>
          ) : (
            <ul>
              {now.data.map((p) => (
                <li key={`${p.start}:${p.title}`}>
                  <strong>{p.title}</strong>
                  <p>
                    {clock(p.start)} – {clock(p.stop)}
                  </p>
                  <p>{p.description}</p>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </>
  );
}
