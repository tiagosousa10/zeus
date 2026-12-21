import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ASPECT_NAMES,
  nextAspect,
  stepSpeed,
  type Aspect,
  type PlayerSettings,
} from "./models";
import { readStored, writeStored } from "./storage";
import type { TracksController } from "./useTracks";

export type Menu =
  | "settings"
  | "speed"
  | "aspect"
  | "quality"
  | "sleep"
  | "subs"
  | "audio"
  | "info"
  | "keys"
  | "subStyle"
  | "online"
  | "more";
export type Sleep = { endsAt: number } | "end" | null;

/** Where Back or Esc leads from a sub-menu; top-level menus close. */
export function parentMenu(menu: Menu): Menu | null {
  if (["speed", "aspect", "quality", "sleep"].includes(menu)) return "settings";
  if (menu === "subStyle" || menu === "online") return "subs";
  return null;
}

export interface PlayerOptions {
  video: RefObject<HTMLVideoElement | null>;
  host: RefObject<HTMLElement | null>;
  settings: PlayerSettings;
  tracks: TracksController;
  live?: boolean;
  /** Keys are ignored while another dialog owns the keyboard. */
  keysEnabled?: () => boolean;
  /** Seeks through the owner when the stream needs a reload to change position. */
  seekTo?: (time: number) => void;
  onChannel?: (delta: 1 | -1) => void;
  onDigits?: (digits: string) => void;
  onNext?: () => void;
  onChannels?: () => void;
  onBack?: () => void;
  media?: { title: string; artist?: string; artwork?: string };
  /** Position and length known by the owner (remuxed streams restart at an offset). */
  timeline?: { current: number; duration: number };
}

const AUDIO_KEY = "zeus.player.audio";
const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  !!target.closest(
    "input:not([type=range]),select,textarea,[contenteditable=true]",
  );

export function usePlayer(options: PlayerOptions) {
  const { video, host, live = false } = options;
  const opts = useRef(options);
  opts.current = options;
  const [paused, setPaused] = useState(true);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState<{ start: number; end: number }[]>(
    [],
  );
  const [volume, setVolumeState] = useState(
    () => readStored(AUDIO_KEY, { volume: 1, muted: false }).volume,
  );
  const [muted, setMuted] = useState(
    () => readStored(AUDIO_KEY, { volume: 1, muted: false }).muted,
  );
  const [speed, setSpeedState] = useState(1);
  const [aspect, setAspect] = useState<Aspect>("original");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [visible, setVisible] = useState(true);
  const [hovering, setHovering] = useState(false);
  const [osd, setOsd] = useState("");
  const [sleep, setSleep] = useState<Sleep>(null);
  const [night, setNight] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });
  const [pip, setPip] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const osdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clickTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const keyboardInput = useRef(false);
  const audioGraph = useRef<{
    context: AudioContext;
    compressor: DynamicsCompressorNode;
    source: MediaElementAudioSourceNode;
  } | null>(null);

  const flash = useCallback((text: string) => {
    setOsd(text);
    clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsd(""), 1200);
  }, []);

  const wake = useCallback(() => {
    setVisible(true);
    clearTimeout(hideTimer.current);
    const hide = () => {
      // Only keyboard users keep the controls while focus sits on them; a mouse click does not.
      if (
        keyboardInput.current &&
        opts.current.host.current?.querySelector(".zp-ui:focus-within")
      )
        hideTimer.current = setTimeout(hide, 1000);
      else setVisible(false);
    };
    hideTimer.current = setTimeout(
      hide,
      opts.current.settings.controlsHideSeconds * 1000,
    );
  }, []);
  useEffect(() => {
    const keyboard = () => (keyboardInput.current = true);
    const pointer = () => (keyboardInput.current = false);
    document.addEventListener("keydown", keyboard, true);
    document.addEventListener("pointerdown", pointer, true);
    return () => {
      document.removeEventListener("keydown", keyboard, true);
      document.removeEventListener("pointerdown", pointer, true);
    };
  }, []);
  useEffect(
    () => () => {
      clearTimeout(hideTimer.current);
      clearTimeout(osdTimer.current);
      clearTimeout(clickTimer.current);
    },
    [],
  );

  const syncTimeline = useCallback(() => {
    const element = video.current;
    if (!element) return;
    const length =
      Number.isFinite(element.duration) && element.duration > 0
        ? element.duration
        : 0;
    setDuration(length);
    setBuffered(
      length
        ? Array.from({ length: element.buffered.length }, (_, i) => ({
            start: Math.max(0, element.buffered.start(i)),
            end: Math.min(length, element.buffered.end(i)),
          })).filter((range) => range.end > range.start)
        : [],
    );
  }, [video]);

  // Media element events are wired once; owners keep their own listeners for sessions.
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.volume = volume;
    element.muted = muted;
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    const onTime = () => setCurrent(element.currentTime);
    const onVolume = () => {
      setVolumeState(element.volume);
      setMuted(element.muted);
      writeStored(AUDIO_KEY, { volume: element.volume, muted: element.muted });
    };
    const onRate = () => setSpeedState(element.playbackRate);
    const onSize = () =>
      setVideoSize({ width: element.videoWidth, height: element.videoHeight });
    const events: [string, () => void][] = [
      ["play", onPlay],
      ["pause", onPause],
      ["timeupdate", onTime],
      ["volumechange", onVolume],
      ["ratechange", onRate],
      ["loadedmetadata", onSize],
      ["resize", onSize],
      ["loadedmetadata", syncTimeline],
      ["durationchange", syncTimeline],
      ["progress", syncTimeline],
    ];
    for (const [name, handler] of events)
      element.addEventListener(name, handler);
    setPaused(element.paused);
    return () => {
      for (const [name, handler] of events)
        element.removeEventListener(name, handler);
    };
    // Volume is restored once from storage; later changes flow from the element.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, syncTimeline]);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const update = () => setPip(document.pictureInPictureElement === element);
    element.addEventListener("enterpictureinpicture", update);
    element.addEventListener("leavepictureinpicture", update);
    return () => {
      element.removeEventListener("enterpictureinpicture", update);
      element.removeEventListener("leavepictureinpicture", update);
      if (document.pictureInPictureElement === element)
        void document.exitPictureInPicture().catch(() => {});
    };
  }, [video]);

  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [host]);

  const play = useCallback(() => {
    void video.current?.play().catch(() => {
      setPaused(true);
      flash("Prime Reproduzir para iniciar o vídeo.");
    });
  }, [video, flash]);
  const toggle = useCallback(() => {
    const element = video.current;
    if (!element) return;
    if (element.paused) play();
    else element.pause();
    wake();
  }, [video, play, wake]);
  const seekTo = useCallback(
    (time: number) => {
      const element = video.current;
      const length = opts.current.timeline?.duration ?? duration;
      if (!element || !length) return;
      const target = Math.max(0, Math.min(length, time));
      if (opts.current.seekTo) opts.current.seekTo(target);
      else element.currentTime = target;
      setCurrent(target);
    },
    [video, duration],
  );
  const seekBy = useCallback(
    (delta: number) => {
      const element = video.current;
      if (!element || live || !(opts.current.timeline?.duration ?? duration))
        return;
      seekTo((opts.current.timeline?.current ?? element.currentTime) + delta);
      flash(`${delta > 0 ? "+" : "−"}${Math.abs(delta)} s`);
    },
    [video, live, duration, seekTo, flash],
  );
  const setVolume = useCallback(
    (value: number) => {
      const element = video.current;
      if (!element) return;
      element.volume = Math.max(0, Math.min(1, Math.round(value * 100) / 100));
      element.muted = element.volume === 0;
    },
    [video],
  );
  const toggleMute = useCallback(() => {
    const element = video.current;
    if (!element) return;
    element.muted = !element.muted;
    flash(
      element.muted
        ? "Sem som"
        : `Volume ${Math.round(element.volume * 100)} %`,
    );
  }, [video, flash]);
  const setSpeed = useCallback(
    (value: number) => {
      if (video.current) video.current.playbackRate = value;
      flash(
        value === 1
          ? "Velocidade normal"
          : `Velocidade ${String(value).replace(".", ",")}×`,
      );
    },
    [video, flash],
  );
  const cycleAspect = useCallback(
    (value?: Aspect) => {
      const next = value ?? nextAspect(aspect);
      setAspect(next);
      flash(`Aspecto · ${ASPECT_NAMES[next]}`);
    },
    [aspect, flash],
  );
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
    else
      // The whole document goes fullscreen, so zapping (which remounts the
      // player) and dialogs portalled to <body> stay on screen.
      void document.documentElement
        .requestFullscreen?.()
        .catch(() => flash("O ecrã inteiro não está disponível agora."));
  }, [flash]);
  const togglePip = useCallback(async () => {
    const element = video.current;
    if (!element || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement === element)
        await document.exitPictureInPicture();
      else await element.requestPictureInPicture();
    } catch {
      flash("A janela flutuante não está disponível para este vídeo.");
    }
  }, [video, flash]);

  const toggleNight = useCallback(() => {
    const element = video.current;
    if (!element) return;
    // Routing a cross-origin stream through Web Audio would silence it.
    const sameOrigin =
      element.currentSrc.startsWith(location.origin) ||
      element.currentSrc.startsWith("blob:");
    if (!sameOrigin) {
      flash("O modo noite não está disponível para esta Fonte.");
      return;
    }
    try {
      if (!audioGraph.current) {
        const context = new AudioContext();
        const source = context.createMediaElementSource(element);
        const compressor = context.createDynamicsCompressor();
        compressor.threshold.value = -40;
        compressor.knee.value = 30;
        compressor.ratio.value = 8;
        source.connect(context.destination);
        audioGraph.current = { context, compressor, source };
      }
      const { context, compressor, source } = audioGraph.current;
      source.disconnect();
      compressor.disconnect();
      const enable = !night;
      if (enable) {
        source.connect(compressor);
        compressor.connect(context.destination);
      } else source.connect(context.destination);
      void context.resume();
      setNight(enable);
      flash(enable ? "Modo noite ligado" : "Modo noite desligado");
    } catch {
      flash("O modo noite não está disponível para este vídeo.");
    }
  }, [video, night, flash]);
  useEffect(
    () => () => {
      void audioGraph.current?.context.close().catch(() => {});
    },
    [],
  );

  const screenshot = useCallback(
    (title: string) => {
      const element = video.current;
      if (!element?.videoWidth) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = element.videoWidth;
        canvas.height = element.videoHeight;
        canvas.getContext("2d")!.drawImage(element, 0, 0);
        canvas.toBlob((blob) => {
          if (!blob) return;
          const link = document.createElement("a");
          link.href = URL.createObjectURL(blob);
          link.download = `Zeus - ${title} ${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.png`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          flash("Captura guardada");
        }, "image/png");
      } catch {
        flash("Esta Fonte não permite capturas de ecrã.");
      }
    },
    [video, flash],
  );

  const startSleep = useCallback(
    (minutes: number | "end" | null) => {
      setSleep(
        minutes === null || minutes === "end"
          ? minutes
          : { endsAt: Date.now() + minutes * 60000 },
      );
      flash(
        minutes === null
          ? "Temporizador desligado"
          : minutes === "end"
            ? "Pára no fim deste vídeo"
            : `Pára daqui a ${minutes} min`,
      );
    },
    [flash],
  );
  useEffect(() => {
    if (!sleep || sleep === "end") return;
    const timer = setTimeout(() => {
      video.current?.pause();
      setSleep(null);
      flash("Temporizador terminado");
    }, sleep.endsAt - Date.now());
    return () => clearTimeout(timer);
  }, [sleep, video, flash]);

  const openMenu = useCallback(
    (value: Menu | null) => {
      setMenu((old) => (old === value ? null : value));
      wake();
    },
    [wake],
  );
  const closeMenu = useCallback(() => {
    // Keep the bar up so focus can return to the button that opened the menu.
    wake();
    setMenu((old) => (old ? parentMenu(old) : null));
  }, [wake]);

  // Single click pauses after a short wait so a double click can claim fullscreen.
  const surfaceClick = useCallback(
    (touch = false) => {
      if (menu) {
        setMenu(null);
        return;
      }
      wake();
      if (!opts.current.settings.clickToPause || opts.current.live) return;
      clearTimeout(clickTimer.current);
      // Touch has no double click to wait for.
      if (touch) toggle();
      else clickTimer.current = setTimeout(toggle, 220);
    },
    [menu, wake, toggle],
  );
  const surfaceDoubleClick = useCallback(
    (touch = false) => {
      clearTimeout(clickTimer.current);
      if (!touch && opts.current.settings.doubleClickFullscreen)
        toggleFullscreen();
    },
    [toggleFullscreen],
  );
  const surfaceWheel = useCallback(
    (deltaY: number) => {
      const element = video.current;
      if (!element || !opts.current.settings.wheelVolume || menu) return;
      setVolume(element.volume + (deltaY < 0 ? 0.05 : -0.05));
      flash(`Volume ${Math.round(element.volume * 100)} %`);
      wake();
    },
    [video, menu, setVolume, flash, wake],
  );

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const o = opts.current;
      if (o.keysEnabled && !o.keysEnabled()) return;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        editable(event.target)
      )
        return;
      const key = event.key;
      const lower = key.toLowerCase();
      if (key === "Tab" && o.host.current?.classList.contains("is-idle")) {
        event.preventDefault();
        o.host.current.querySelector<HTMLElement>(".zp-skip")?.focus();
        wake();
        return;
      }
      if (
        event.target instanceof HTMLInputElement &&
        event.target.type === "range" &&
        key.startsWith("Arrow")
      )
        return;
      if (key === "Escape") {
        if (menu) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeMenu();
          return;
        }
        if (document.fullscreenElement) return;
        if (o.onBack) {
          event.preventDefault();
          event.stopImmediatePropagation();
          o.onBack();
        }
        return;
      }
      wake();
      if (key === "?") return openMenu("keys");
      if (lower === "i") return openMenu("info");
      if (menu && key !== " ") return;
      const onButton =
        event.target instanceof HTMLElement &&
        !!event.target.closest("button,a");
      const handled = () => event.preventDefault();
      if (
        (key === " " && !onButton) ||
        lower === "k" ||
        key === "MediaPlayPause"
      ) {
        handled();
        if (!o.live) toggle();
        return;
      }
      if (o.live && /^[0-9]$/.test(key) && o.onDigits) return o.onDigits(key);
      if (
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "PageUp" ||
        key === "PageDown" ||
        key === "ChannelUp" ||
        key === "ChannelDown"
      ) {
        handled();
        const up = key === "ArrowUp" || key === "PageUp" || key === "ChannelUp";
        if (o.live && o.onChannel) o.onChannel(up ? -1 : 1);
        else if (key === "ArrowUp" || key === "ArrowDown") {
          setVolume((video.current?.volume ?? 1) + (up ? 0.05 : -0.05));
          flash(`Volume ${Math.round((video.current?.volume ?? 0) * 100)} %`);
        }
        return;
      }
      if (
        !o.live &&
        (key === "ArrowLeft" ||
          key === "ArrowRight" ||
          lower === "j" ||
          lower === "l")
      ) {
        handled();
        seekBy(
          (key === "ArrowLeft" || lower === "j" ? -1 : 1) *
            o.settings.seekSeconds,
        );
        return;
      }
      if (key === "Enter" && o.live && o.onChannels && !onButton) {
        handled();
        return o.onChannels();
      }
      if (key === "MediaTrackNext" || key === "MediaTrackPrevious") {
        if (o.live && o.onChannel)
          o.onChannel(key === "MediaTrackNext" ? 1 : -1);
        else if (key === "MediaTrackNext") o.onNext?.();
        return;
      }
      if (lower === "c") {
        const tracks = o.tracks;
        if (tracks.toggleSubs())
          flash(
            tracks.activeSub >= 0 ? "Legendas desligadas" : "Legendas ligadas",
          );
        else
          flash(
            o.live ? "Sem legendas neste canal" : "Sem legendas neste vídeo",
          );
        return;
      }
      if ((lower === "z" || lower === "x") && o.tracks.activeSub >= 0) {
        const next = o.tracks.subDelay + (lower === "z" ? -0.1 : 0.1);
        o.tracks.setSubDelay(next);
        flash(`Atraso das legendas ${formatDelay(next)}`);
        return;
      }
      if ((key === "<" || key === ">") && !o.live) {
        setSpeed(
          stepSpeed(video.current?.playbackRate ?? 1, key === ">" ? 1 : -1),
        );
        return;
      }
      if (lower === "n" && !o.live) return o.onNext?.();
      if (lower === "f") return toggleFullscreen();
      if (lower === "m") return toggleMute();
      if (lower === "a") return cycleAspect();
      if (key === "+" || key === "=" || key === "-") {
        setVolume((video.current?.volume ?? 1) + (key === "-" ? -0.05 : 0.05));
        flash(`Volume ${Math.round((video.current?.volume ?? 0) * 100)} %`);
      }
    };
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  }, [
    menu,
    closeMenu,
    openMenu,
    wake,
    toggle,
    seekBy,
    setVolume,
    setSpeed,
    toggleFullscreen,
    toggleMute,
    cycleAspect,
    flash,
    video,
  ]);

  const {
    title: mediaTitle,
    artist: mediaArtist,
    artwork: mediaArtwork,
  } = options.media ?? {};
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !mediaTitle) return;
    session.metadata = new MediaMetadata({
      title: mediaTitle,
      artist: mediaArtist ?? "Zeus",
      artwork: mediaArtwork ? [{ src: mediaArtwork }] : [],
    });
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => play()],
      ["pause", () => video.current?.pause()],
      [
        "seekbackward",
        live ? null : () => seekBy(-opts.current.settings.seekSeconds),
      ],
      [
        "seekforward",
        live ? null : () => seekBy(opts.current.settings.seekSeconds),
      ],
      [
        "previoustrack",
        live ? () => opts.current.onChannel?.(-1) : () => seekTo(0),
      ],
      [
        "nexttrack",
        live
          ? () => opts.current.onChannel?.(1)
          : opts.current.onNext
            ? () => opts.current.onNext?.()
            : null,
      ],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported actions are optional.
      }
    }
    return () => {
      session.metadata = null;
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // Ignore.
        }
      }
    };
  }, [
    mediaTitle,
    mediaArtist,
    mediaArtwork,
    live,
    play,
    seekBy,
    seekTo,
    video,
  ]);
  useEffect(() => {
    const session = navigator.mediaSession;
    const length = opts.current.timeline?.duration ?? duration;
    const position = opts.current.timeline?.current ?? current;
    if (!session || live || !length) return;
    try {
      session.setPositionState({
        duration: length,
        position: Math.min(position, length),
        playbackRate: speed,
      });
    } catch {
      // Ignore invalid states during source changes.
    }
  }, [live, duration, speed, Math.floor(current / 15)]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    paused,
    current: options.timeline?.current ?? current,
    duration: options.timeline?.duration ?? duration,
    buffered: options.timeline ? [] : buffered,
    pip,
    volume,
    muted,
    speed,
    aspect,
    menu,
    visible: visible || (paused && !live) || !!menu || hovering,
    osd,
    sleep,
    night,
    showRemaining,
    fullscreen,
    videoSize,
    live,
    /** Channel up/down through the owner's debounced zapping. */
    zap: options.onChannel
      ? (delta: 1 | -1) => opts.current.onChannel?.(delta)
      : undefined,
    flash,
    wake,
    hide: () => {
      clearTimeout(hideTimer.current);
      setHovering(false);
      setVisible(false);
    },
    setHovering,
    play,
    toggle,
    seekTo,
    seekBy,
    setVolume,
    toggleMute,
    setSpeed,
    cycleAspect,
    toggleFullscreen,
    togglePip,
    toggleNight,
    screenshot,
    startSleep,
    openMenu,
    closeMenu,
    setMenu,
    setShowRemaining,
    surfaceClick,
    surfaceDoubleClick,
    surfaceWheel,
    syncTimeline,
  };
}
export type PlayerController = ReturnType<typeof usePlayer>;

export const formatDelay = (value: number) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1).replace(".", ",")} s`;
