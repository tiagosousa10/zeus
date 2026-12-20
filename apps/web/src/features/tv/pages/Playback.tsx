import { appSettings, clock } from "../../../shared/models/settings";
import { PlaybackRecovery } from "../models/recovery";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import type Hls from "hls.js";
import { useTV } from "../hooks/state";
import { Modal, hasOpenModal, lockDocumentScroll } from "../components/ui";
import { ApiError, tvAPI } from "../services/data";
import type { Programme, Source, TVChannel } from "../models/types";
import { PlayerSources } from "../components/PlayerSources";
import { DOWNLOADS_KEY } from "../hooks/useDownloads";
import type { Downloads } from "../models/types";
import {
  playbackDuration,
  playbackPosition,
  ZAP_DELAY,
  progressKey,
  searchableTitle,
  serializeStart,
  type PlaybackSession,
} from "../models/playback-helpers";
import { useMemberState } from "../../../shared/hooks/session";
import { recordWatched } from "../../../../../../packages/contracts/tv-preferences";
import { PlayerChannels } from "../components/PlayerChannels";
import { CatchupDialog, catchupTarget } from "../components/CatchupDialog";
import { RECORD_AFTER, useRecordings } from "../hooks/useRecordings";
import {
  PlayerChrome,
  PlayerError,
  PlayerLoading,
  type Corner,
  type MoreAction,
} from "../../../shared/player/PlayerChrome";
import { Icon } from "../../../shared/player/icons";
import {
  channelFromDigits,
  channelInitials,
  playerSettings,
} from "../../../shared/player/models";
import { readStored, writeStored } from "../../../shared/player/storage";
import { usePlayer } from "../../../shared/player/usePlayer";
import { useTracks } from "../../../shared/player/useTracks";

const CORNER_KEY = "zeus.player.miniCorner";
const elapsed = (since: number) => {
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const dayName = (time: number) => {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (days === 0) return "Hoje";
  if (days === 1) return "Ontem";
  const weekday = day
    .toLocaleDateString("pt-PT", { weekday: "short" })
    .replace(".", "");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${day.getDate()}`;
};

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
    <PlaybackView
      // Live and each catch-up of the same channel are distinct sessions.
      key={`${tv.listId}:${progressKey(target)}:${target.section === "live" ? (target.catchup?.start ?? "live") : ""}:${target.source ? `${target.source.listId}/${target.source.id}` : ""}`}
      opener={opener}
    />
  );
}
/** Automatic switches to another list before giving up on a title. */
const MAX_SWITCHES = 2;
const NOTE_MS = 6000;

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
  const streaming = appSettings(member.preferences);
  // Playback is keyed by list and content; a preference save must not reopen its lease.
  const [target] = useState(() => tv.target!);
  const client = useQueryClient();
  const sourcesKey = [
    "tv",
    listId,
    "sources",
    target.section,
    target.id,
    target.episodeId,
  ];
  const where = (t: { source?: Source }) =>
    t.source ? `${t.source.listId}:${t.source.id}` : `${listId}:${target.id}`;
  /** Plays the same content from another list, keeping the position. */
  const switchTo = (source: Source | undefined, at: number, auto = false) => {
    const tried = [
      ...new Set([...(target.failover?.tried ?? []), where(target)]),
    ];
    const next = {
      ...target,
      source: source && source.listId !== listId ? source : undefined,
      failover: auto
        ? { tried, count: (target.failover?.count ?? 0) + 1 }
        : undefined,
      ...(target.section !== "live" && at > 0 ? { start: Math.floor(at) } : {}),
    };
    if (target.inline) tv.preview(next);
    else tv.play(next);
  };
  const tryFailover = useEffectEvent(async (at: number) => {
    const count = target.failover?.count ?? 0;
    const catchupTarget = target.section === "live" && target.catchup;
    if (
      member.preferences.sourceFailover === false ||
      count >= MAX_SWITCHES ||
      catchupTarget
    )
      return false;
    const sources = await client
      .fetchQuery({
        queryKey: sourcesKey,
        queryFn: ({ signal }) =>
          tvAPI.sources(
            listId,
            target.section,
            target.id,
            target.episodeId,
            signal,
          ),
        staleTime: 5 * 60_000,
      })
      .catch(() => [] as Source[]);
    const tried = new Set([...(target.failover?.tried ?? []), where(target)]);
    const next = sources.find((s) => !tried.has(`${s.listId}:${s.id}`));
    if (!next) return false;
    switchTo(next, at, true);
    return true;
  });
  const resumePosition = useEffectEvent(
    () => target.start ?? tv.prefs.progress[progressKey(target)]?.position ?? 0,
  );
  const [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    // Members who prefer the compatible format start channels in it.
    [compatibility, setCompatibility] = useState(
      () =>
        streaming.streamFormat === "compat" &&
        target.section === "live" &&
        !target.catchup,
    ),
    [loading, setLoading] = useState(true),
    [retrying, setRetrying] = useState(0),
    [channelsOpen, setChannelsOpen] = useState(false),
    [sourcesOpen, setSourcesOpen] = useState(false),
    [zapping, setZapping] = useState<{
      channel?: TVChannel;
      number?: number;
      label: string;
    } | null>(null),
    [switchNote, setSwitchNote] = useState(() =>
      target.failover?.count && target.source
        ? `Falhou na lista anterior · a tentar na lista ${target.source.listName} (${target.failover.count} de ${MAX_SWITCHES})`
        : "",
    ),
    [guideOpen, setGuideOpen] = useState(false),
    [needsStart, setNeedsStart] = useState(false),
    [position, setPosition] = useState(0),
    [digits, setDigits] = useState(""),
    [played, setPlayed] = useState(false),
    [mode, setMode] = useState<"full" | "mini" | "inline">(() =>
      tv.target?.inline ? "inline" : "full",
    ),
    [corner, setCorner] = useState<Corner>(() =>
      readStored<Corner>(CORNER_KEY, "br"),
    ),
    [duration, setDuration] = useState(
      (target.section === "live" ? target.catchup?.duration : undefined) ??
        tv.prefs.progress[progressKey(target)]?.duration ??
        0,
    ),
    [catchupOffset, setCatchupOffset] = useState(0),
    [catchupOpen, setCatchupOpen] = useState(false);
  const session = useRef<PlaybackSession | null>(null),
    base = useRef(0),
    total = useRef(duration),
    saveRef = useRef<(element?: HTMLVideoElement | null) => void>(() => {});
  const failure = useRef<() => void>(() => {});
  const recorded = useRef(false);
  const catchupResume = useRef<number | null>(null);
  const [recovery] = useState(
    () => new PlaybackRecovery(() => setAttempt((x) => x + 1)),
  );
  useEffect(() => () => recovery.dispose(), [recovery]);
  useEffect(() => {
    if (!switchNote) return;
    const timer = setTimeout(() => setSwitchNote(""), NOTE_MS);
    return () => clearTimeout(timer);
  }, [switchNote]);
  // A channel either plays live or, with catch-up, a past programme from its archive.
  const isChannel = target.section === "live";
  const catchup = target.section === "live" ? target.catchup : undefined;
  const isLive = isChannel && !catchup;
  const tracks = useTracks({
    video,
    hls,
    contentKey: `${listId}:${progressKey(target)}`,
  });
  // Zapping follows the chosen order when it is stable; recent and most
  // watched would reshuffle on every zap, so they zap in the list's order.
  const zapSort =
    tv.prefs.liveSort === "name" || tv.prefs.liveSort === "number"
      ? tv.prefs.liveSort
      : undefined;
  const dock = useQuery({
    queryKey: [
      "tv",
      listId,
      "dock",
      target.categoryId,
      target.id,
      zapSort,
      tv.visibility,
    ],
    enabled: isChannel && !!target.categoryId,
    queryFn: ({ signal }) =>
      tvAPI.page<TVChannel>(listId, "live", target.categoryId!, 0, signal, {
        anchor: target.id,
        sort: zapSort,
      }),
  });
  // Shares the channel list's cache; asked for only while a channel change is shown.
  const zapGuide = useQuery({
    queryKey: ["tv", listId, "now", target.categoryId, tv.visibility],
    enabled: isChannel && !!target.categoryId && (!!zapping || !!digits),
    queryFn: ({ signal }) => tvAPI.now(listId, target.categoryId!, signal),
    staleTime: 60000,
  });
  const now = useQuery({
    queryKey: ["tv", listId, "channel-guide", target.id, tv.visibility],
    enabled: isChannel,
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
    enabled: !isChannel,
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
  const online = useMemo(() => {
    const d = metadata.data;
    if (!d) return undefined;
    const { title, year } = searchableTitle(d.name);
    const ep =
      "seasons" in d
        ? d.seasons
            .flatMap((s) => s.episodes)
            .find((e) => e.id === target.episodeId)
        : undefined;
    return {
      contentKey: `${listId}:${progressKey(target)}`,
      query: title,
      year: d.year ?? year,
      ...("tmdbId" in d && d.tmdbId && /^\d+$/.test(d.tmdbId)
        ? { tmdbId: d.tmdbId }
        : {}),
      ...(ep ? { season: ep.season, episode: ep.number } : {}),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metadata.data, listId, target.id, target.episodeId]);
  saveRef.current = (element = video.current) => {
    const v = element;
    if (!v || (!isChannel && v.readyState === 0)) return;
    const p = playbackPosition(v.currentTime, base.current);
    if (isChannel) {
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
    let paced: ReturnType<typeof setTimeout> | undefined;
    let failed = false;
    const fail = () => {
      if (disposed || failed) return;
      failed = true;
      // Read before the element is reset, which sends it back to 0.
      const at = playbackPosition(v.currentTime, base.current);
      const useCompatibility =
        isChannel && !compatibility && session.current?.compatibilityAvailable;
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
      } else if (isChannel && recovery.fail()) {
        // A catch-up retry resumes where the video was, not at the last seek.
        if (catchup) catchupResume.current = Math.floor(at);
        setRetrying(recovery.count);
        setError("");
      } else {
        setRetrying(0);
        // Before giving up, the same content may play from another list.
        void tryFailover(at).then((switched) => {
          if (!switched && !disposed)
            setError(
              isLive
                ? `O canal não respondeu após ${recovery.attempts} novas tentativas. Escolhe outro canal ou tenta novamente.`
                : "Não foi possível reproduzir. Tenta de novo.",
            );
        });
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
      setPlayed(true);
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
      // Seeking a catch-up asks the archive for a new starting point.
      const offset = catchupResume.current ?? catchupOffset;
      const request =
        target.section === "live" && target.catchup && offset
          ? {
              ...target,
              catchup: {
                ...target.catchup,
                start: target.catchup.start + offset * 1000,
                duration: Math.max(60, target.catchup.duration - offset),
              },
            }
          : target;
      // A film or episode kept on this Mac plays from the disk.
      const saved =
        target.section !== "live" && !target.source
          ? client
              .getQueryData<Downloads>(DOWNLOADS_KEY)
              ?.items.find(
                (d) =>
                  d.status === "done" &&
                  d.listId === listId &&
                  d.section === target.section &&
                  d.itemId === target.id &&
                  d.episodeId === target.episodeId,
              )
          : undefined;
      if (saved) {
        const start = resumePosition();
        base.current = 0;
        v.src = tvAPI.downloadFile(saved.id);
        if (start)
          v.addEventListener(
            "loadedmetadata",
            () => {
              if (!disposed) v.currentTime = start;
            },
            { once: true },
          );
        void v.play().catch(() => {});
        return;
      }
      const source = target.source;
      const s = await tvAPI.start(
        source?.listId ?? listId,
        source
          ? ({
              ...request,
              id: source.id,
              ...(source.episodeId ? { episodeId: source.episodeId } : {}),
            } as typeof request)
          : request,
        startController.signal,
        { compatibility },
      );
      if (disposed || failed) {
        await stopToken(s);
        return;
      }
      session.current = s;
      if (!s.url.startsWith("/api/iptv/play/"))
        throw new Error("Endereço de reprodução inválido.");
      const start = isChannel ? 0 : resumePosition();
      base.current = catchup ? offset : s.remux ? start : 0;
      const url = s.url + (s.remux && start ? `?t=${start}` : "");
      if (s.type === "hls") {
        const { default: Hls } = await import("hls.js");
        if (disposed || failed) return;
        // Electron advertises native HLS as "maybe" even for channels it cannot decode.
        // Use MSE when available and retain native HLS for browsers without it.
        if (!Hls.isSupported()) {
          v.src = url;
        } else {
          const h = new Hls(
            isLive ? { maxBufferLength: streaming.bufferSeconds } : {},
          );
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
          throw new Error("O Zeus não consegue reproduzir este canal.");
        const p = m.createPlayer({ type: "mpegts", isLive: !catchup, url });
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
      if (!s.remux && !isChannel && start)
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
    }).catch((e: unknown) => {
      if (disposed || failed) return;
      // The server is pacing new streams to protect the provider: wait, without spending a retry.
      if (e instanceof ApiError && e.code === "rate_limited") {
        clearTimeout(watchdog);
        paced = setTimeout(
          () => setAttempt((x) => x + 1),
          (e.retryAfter ?? 1) * 1000,
        );
        return;
      }
      fail();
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
      clearTimeout(paced);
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
  }, [
    listId,
    attempt,
    streaming.bufferSeconds,
    compatibility,
    isLive,
    isChannel,
    catchup,
    catchupOffset,
    recovery,
    target,
    client,
  ]);

  const playChannel = (channel: TVChannel) =>
    tv.play({
      section: "live",
      id: channel.id,
      title: channel.name,
      categoryId: channel.categoryId,
    });
  // Channel changes wait for the keys to settle, so holding ↑/↓ opens one stream, not many.
  const zap = useRef<{ delta: number; timer?: ReturnType<typeof setTimeout> }>({
    delta: 0,
  });
  useEffect(() => () => clearTimeout(zap.current.timer), []);
  const queueChange = (delta: number) => {
    const z = zap.current;
    z.delta += delta;
    const items = dock.data?.items ?? [];
    const at = items.findIndex((c) => c.id === target.id) + z.delta;
    const next = items[at];
    setZapping({
      channel: next,
      number: next
        ? (next.number ?? (dock.data?.page ?? 0) * 48 + at + 1)
        : undefined,
      label: next?.name ?? (z.delta > 0 ? `+${z.delta}` : `${z.delta}`),
    });
    clearTimeout(z.timer);
    z.timer = setTimeout(() => {
      const total = z.delta;
      z.delta = 0;
      setZapping(null);
      if (total) void change(total);
    }, ZAP_DELAY);
  };
  const change = async (delta: number) => {
    const current = dock.data;
    if (!current) return;
    let channels = current.items;
    let index = channels.findIndex((c) => c.id === target.id) + delta;
    if (index < 0 || index >= channels.length) {
      // Several presses can cross a page: work from the absolute position, wrapping around.
      const total = Math.max(1, current.total);
      const at = channels.findIndex((c) => c.id === target.id);
      const position =
        (((current.page * 48 + Math.max(0, at) + delta) % total) + total) %
        total;
      const nextPage = Math.floor(position / 48);
      try {
        const adjacent = await tvAPI.page<TVChannel>(
          listId,
          "live",
          target.categoryId!,
          nextPage,
          requestLifetime.current?.signal,
          { sort: zapSort },
        );
        // This view may have been replaced while fetching the adjacent page.
        if (!video.current) return;
        channels = adjacent.items;
        index = Math.min(position % 48, channels.length - 1);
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

  const catchupSeek = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(catchupSeek.current), []);
  const seek = (time: number) => {
    const v = video.current,
      s = session.current;
    if (!v || !s) return;
    if (catchup) {
      // Clicks close together become one new request to the archive.
      catchupResume.current = null;
      setPosition(time);
      clearTimeout(catchupSeek.current);
      catchupSeek.current = setTimeout(
        () =>
          setCatchupOffset(
            Math.floor(Math.max(0, Math.min(time, catchup.duration - 30))),
          ),
        250,
      );
      return;
    }
    if (s.remux) {
      v.pause();
      base.current = time;
      v.src = s.url + `?t=${time}`;
      v.load();
      void v.play().catch(() => {});
    } else v.currentTime = time;
    setPosition(time);
  };
  const mini = mode !== "full";
  // A preview whose slot left the page (another view) carries on as mini player.
  // The short wait lets a slot mounted in the same render register first.
  const slot = tv.previewSlot;
  useEffect(() => {
    if (mode !== "inline" || slot) return;
    const timer = setTimeout(() => setMode("mini"), 50);
    return () => clearTimeout(timer);
  }, [mode, slot]);
  // One stable element is moved between <body> and the preview slot, so the
  // video keeps playing instead of being remounted by a new portal container.
  const [mount] = useState(() => {
    const element = document.createElement("div");
    element.className = "tv-player-mount";
    return element;
  });
  useLayoutEffect(() => {
    const parent = mode === "inline" && slot ? slot : document.body;
    if (mount.parentNode !== parent) parent.appendChild(mount);
  }, [mode, slot, mount]);
  useLayoutEffect(() => () => mount.remove(), [mount]);
  // The full player covers the page; mini and preview give it back.
  const wasFull = useRef(false);
  useEffect(() => {
    if (mode === "mini" || (mode === "inline" && wasFull.current))
      opener.current?.focus({ preventScroll: true });
    wasFull.current = mode === "full";
    if (mode !== "full") return;
    const page = document.querySelector(".tv-app");
    const unlock = lockDocumentScroll();
    page?.setAttribute("inert", "");
    return () => {
      unlock();
      page?.removeAttribute("inert");
    };
  }, [mode, opener]);
  // Playing the same content again from the page reopens the full player.
  useEffect(() => {
    if (!tv.target || tv.target === target) return;
    opener.current = document.activeElement as HTMLElement | null;
    setMode(tv.target.inline ? "inline" : "full");
  }, [tv.target, target, opener]);
  useEffect(() => {
    // Counts once per channel view, after it really plays outside a preview.
    if (!isLive || !played || mode === "inline" || recorded.current) return;
    // Catch-up does not count as watching the channel live.
    recorded.current = true;
    void tv
      .updatePrefs((old) => ({
        ...old,
        watched: recordWatched(old.watched, target.id, Date.now()),
      }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [played, mode]);
  const minimize = useCallback(() => {
    if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
    // Back to the page's preview when it has one, so a mini player does not cover it.
    if (slot) setMode("inline");
    else if (settings.miniPlayer) setMode("mini");
    else tv.stop();
  }, [slot, settings.miniPlayer, tv]);

  const programme = now.data?.find(
      (p) => p.start <= Date.now() && p.stop > Date.now(),
    ),
    nextProgramme = now.data?.find((p) => p.start > Date.now());
  const channel = isChannel
    ? dock.data?.items.find((c) => c.id === target.id)
    : undefined;
  const logo = isChannel
    ? dock.data?.items.find((c) => c.id === target.id)?.logo
    : undefined;
  const recordings = useRecordings();
  const liveRecording = isLive
    ? recordings.active(listId, target.id)
    : undefined;
  const toggleRecording = () => {
    if (liveRecording) {
      void recordings.stop(liveRecording).catch(() => {});
      return;
    }
    const now = Date.now();
    void recordings
      .record({
        listId,
        channelId: target.id,
        channelName: target.title || "Canal",
        ...(logo ? { logo } : {}),
        title: programme?.title || target.title || "Gravação",
        start: now,
        // Until the programme ends, or two hours without a guide.
        end: programme ? programme.stop + RECORD_AFTER : now + 2 * 3600_000,
      })
      .catch(() => {});
  };
  const { notice, clearNotice } = recordings;
  useEffect(() => {
    if (!notice) return;
    flashRef.current(notice);
    clearNotice();
  }, [notice, clearNotice]);
  const flashRef = useRef<(text: string) => void>(() => {});
  const player = usePlayer({
    video,
    host: root,
    settings,
    tracks,
    live: isLive,
    keysEnabled: () => !mini && !hasOpenModal(),
    seekTo: seek,
    timeline: isLive ? undefined : { current: position, duration },
    onChannel: queueChange,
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
  flashRef.current = player.flash;
  const more: MoreAction[] = [
    ...(isLive
      ? [
          {
            label: liveRecording ? "Parar gravação" : "Gravar",
            icon: "record",
            record: true,
            pressed: !!liveRecording,
            onClick: toggleRecording,
          },
          ...(channel?.archiveDays && programme
            ? [
                {
                  label: "Ver desde o início",
                  icon: "restart",
                  onClick: () =>
                    tv.play(
                      catchupTarget(
                        { ...channel, archiveDays: channel.archiveDays! },
                        programme,
                      ),
                    ),
                },
              ]
            : []),
          ...(channel?.archiveDays
            ? [
                {
                  label: "Ver de novo",
                  icon: "rewind",
                  onClick: () => setCatchupOpen(true),
                },
              ]
            : []),
          {
            label: "Guia do canal",
            icon: "clock",
            onClick: () => setGuideOpen(true),
          },
          {
            label: "Abrir em multi-ecrã",
            icon: "grid",
            onClick: () => tv.openMulti(target.id),
          },
        ]
      : []),
    ...(catchup
      ? []
      : [
          {
            label: "Fontes",
            icon: "sources",
            pressed: sourcesOpen,
            onClick: () => setSourcesOpen((open) => !open),
          },
        ]),
  ];
  const typedChannel = digits
    ? dock.data?.items[channelFromDigits(digits, dock.data?.items ?? [])]
    : undefined;
  const programmeLine = catchup
    ? `${catchup.title} · ${dayName(catchup.start)} ${clock(catchup.start)} · desde o início`
    : isLive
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
          online={online}
          host={root}
          video={video}
          tv
          className="tv-player"
          title={target.title || "Reprodução"}
          subtitle={programmeLine}
          leading={
            isChannel && (
              <span className="zp-logo" aria-hidden="true">
                {logo ? (
                  <img src={logo} alt="" />
                ) : (
                  channelInitials(target.title || "TV", channel?.number)
                )}
              </span>
            )
          }
          badges={
            catchup ? (
              <span className="zp-badge zp-badge--rewind">↺ A rever</span>
            ) : (
              isLive && (
                <>
                  <span className="zp-badge zp-badge--live">Em direto</span>
                  {liveRecording && (
                    <span className="zp-badge zp-badge--rec">
                      A gravar · {elapsed(liveRecording.start)}
                    </span>
                  )}
                </>
              )
            )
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
                  inline: mode === "inline",
                  onExpand: () => setMode("full"),
                  onClose: tv.stop,
                }
              : undefined
          }
          actions={
            catchup ? (
              <button
                className="zp-pill"
                onClick={() =>
                  tv.play({
                    section: "live",
                    id: target.id,
                    title: target.title,
                    categoryId: target.categoryId,
                  })
                }
              >
                ● Voltar ao direto
              </button>
            ) : (
              isLive && (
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
              )
            )
          }
          more={more}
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
              >
                {isLive && !mini && (
                  <>
                    <button
                      className="zp-pill"
                      onClick={() => setChannelsOpen(true)}
                    >
                      Ver canais
                    </button>
                    <button className="zp-pill" onClick={() => queueChange(1)}>
                      Canal seguinte
                    </button>
                  </>
                )}
              </PlayerError>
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
              {zapping && !digits && (
                <ZapCard
                  {...zapping}
                  guide={zapping.channel && zapGuide.data?.[zapping.channel.id]}
                />
              )}
              {digits && (
                <ZapCard
                  number={digits}
                  channel={typedChannel}
                  label={typedChannel?.name ?? "Sem canal"}
                  guide={typedChannel && zapGuide.data?.[typedChannel.id]}
                />
              )}
              {isChannel && channelsOpen && (
                <PlayerChannels onClose={() => setChannelsOpen(false)} />
              )}
              {sourcesOpen && (
                <PlayerSources
                  queryKey={sourcesKey}
                  current={target.source}
                  onClose={() => setSourcesOpen(false)}
                  onChoose={(source) => {
                    setSourcesOpen(false);
                    switchTo(
                      source,
                      video.current
                        ? playbackPosition(
                            video.current.currentTime,
                            base.current,
                          )
                        : 0,
                    );
                  }}
                />
              )}
              {switchNote && (
                <p className="tv-switch-note" role="status">
                  ⟳ {switchNote}
                </p>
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
        mount,
      )}
      {catchupOpen && channel?.archiveDays && (
        <CatchupDialog
          channel={{ ...channel, archiveDays: channel.archiveDays }}
          onClose={() => setCatchupOpen(false)}
        />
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

function ZapCard({
  number,
  channel,
  label,
  guide,
}: {
  number?: number | string;
  channel?: TVChannel;
  label: string;
  guide?: { now?: Programme; next?: Programme };
}) {
  return (
    <div className="zp-number" aria-live="polite">
      {number !== undefined && <b>{number}</b>}
      {channel && (
        <span className="zp-logo" aria-hidden="true">
          {channel.logo ? (
            <img src={channel.logo} alt="" />
          ) : (
            channelInitials(channel.name, channel.number)
          )}
        </span>
      )}
      <span className="zp-number__t">
        <strong>{label}</strong>
        {guide?.now && (
          <small>
            <b>Agora</b> {guide.now.title}
          </small>
        )}
        {guide?.next && (
          <small>
            <b>A seguir</b> {clock(guide.next.start)} · {guide.next.title}
          </small>
        )}
      </span>
    </div>
  );
}
