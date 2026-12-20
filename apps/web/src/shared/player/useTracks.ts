import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type Hls from "hls.js";
import {
  qualityLabel,
  recallTrack,
  rememberTrack,
  shiftCue,
  trackLabel,
  type TrackChoice,
  type TrackChoices,
} from "./models";
import { readStored, writeStored } from "./storage";

export type Track = { id: number; label: string; lang?: string; tag?: string };
type NativeAudioTrack = {
  label: string;
  language: string;
  enabled: boolean;
  kind?: string;
};
type NativeVideo = HTMLVideoElement & {
  audioTracks?: ArrayLike<NativeAudioTrack> & EventTarget;
};

const CHOICES_KEY = "zeus.player.tracks";
const DELAYS_KEY = "zeus.player.delays";
const MAX_DELAYS = 400;
type Delays = Record<string, { delay: number; at: number }>;
const subtitleTracks = (video: HTMLVideoElement) =>
  Array.from(video.textTracks).filter(
    (track) => track.kind === "subtitles" || track.kind === "captions",
  );
const tagOf = (track: TextTrack) =>
  /forced/i.test(track.label)
    ? "Forçadas"
    : track.kind === "captions" || /sdh|cc\b/i.test(track.label)
      ? "SDH"
      : undefined;
const matches = (track: Track, choice: TrackChoice) =>
  choice !== "off" &&
  ((!!choice.lang && track.lang === choice.lang) ||
    (!!choice.label && track.label === choice.label));

/** One view over hls.js and native tracks; subtitles always render through video.textTracks. */
export function useTracks({
  video,
  hls,
  contentKey,
  preferSub,
}: {
  video: RefObject<HTMLVideoElement | null>;
  hls: RefObject<Hls | null>;
  contentKey: string;
  /** Default subtitle when the member never chose one for this content. */
  preferSub?: (tracks: Track[]) => number;
}) {
  const [audio, setAudio] = useState<Track[]>([]);
  const [subs, setSubs] = useState<Track[]>([]);
  const [qualities, setQualities] = useState<Track[]>([]);
  const [activeAudio, setActiveAudio] = useState(-1);
  const [activeSub, setActiveSub] = useState(-1);
  const [activeQuality, setActiveQuality] = useState(-1);
  const [subDelay, setSubDelayState] = useState(0);
  const lastSub = useRef(0);
  const picked = useRef({ audio: false, sub: false });
  const delay = useRef(0);
  const originals = useRef(
    new WeakMap<TextTrackCue, { start: number; end: number }>(),
  );

  const shiftCues = useCallback(() => {
    const element = video.current;
    if (!element) return;
    for (const track of subtitleTracks(element))
      for (const cue of Array.from(track.cues ?? [])) {
        let original = originals.current.get(cue);
        if (!original) {
          original = { start: cue.startTime, end: cue.endTime };
          originals.current.set(cue, original);
        }
        shiftCue(cue, original, delay.current);
      }
  }, [video]);

  const refresh = useCallback(() => {
    const element = video.current as NativeVideo | null;
    if (!element) return;
    const player = hls.current;
    const audioList: Track[] = player?.audioTracks.length
      ? player.audioTracks.map((t, id) => ({
          id,
          label: trackLabel(t.name, t.lang, `Faixa ${id + 1}`),
          lang: t.lang,
        }))
      : Array.from(element.audioTracks ?? []).map((t, id) => ({
          id,
          label: trackLabel(t.label, t.language, `Faixa ${id + 1}`),
          lang: t.language,
        }));
    setAudio(audioList);
    setActiveAudio(
      player?.audioTracks.length
        ? player.audioTrack
        : Array.from(element.audioTracks ?? []).findIndex((t) => t.enabled),
    );
    const text = subtitleTracks(element);
    setSubs(
      text.map((t, id) => ({
        id,
        label: trackLabel(t.label, t.language, `Legenda ${id + 1}`),
        lang: t.language,
        tag: tagOf(t),
      })),
    );
    setActiveSub(text.findIndex((t) => t.mode === "showing"));
    setQualities(
      (player?.levels ?? []).map((level, id) => ({
        id,
        label: [
          qualityLabel(level.height) || `${level.height}p`,
          level.bitrate ? `${(level.bitrate / 1e6).toFixed(1)} Mb/s` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    );
    setActiveQuality(
      player ? (player.autoLevelEnabled ? -1 : player.currentLevel) : -1,
    );
  }, [video, hls]);

  const selectAudio = useCallback(
    (id: number, remember = true) => {
      const element = video.current as NativeVideo | null;
      const player = hls.current;
      if (player?.audioTracks.length) player.audioTrack = id;
      else
        Array.from(element?.audioTracks ?? []).forEach((t, i) => {
          t.enabled = i === id;
        });
      setActiveAudio(id);
      if (remember) {
        picked.current.audio = true;
        const track = audio[id];
        if (track)
          store(contentKey, "audio", { lang: track.lang, label: track.label });
      }
    },
    [video, hls, audio, contentKey],
  );

  const selectSub = useCallback(
    (id: number, remember = true) => {
      const element = video.current;
      if (!element) return;
      subtitleTracks(element).forEach((t, i) => {
        t.mode = i === id ? "showing" : "disabled";
      });
      if (id >= 0) lastSub.current = id;
      setActiveSub(id);
      shiftCues();
      if (remember) {
        picked.current.sub = true;
        const track = subs[id];
        store(
          contentKey,
          "sub",
          track ? { lang: track.lang, label: track.label } : "off",
        );
      }
    },
    [video, subs, contentKey, shiftCues],
  );

  const toggleSubs = useCallback(() => {
    if (!subs.length) return false;
    selectSub(activeSub >= 0 ? -1 : Math.min(lastSub.current, subs.length - 1));
    return true;
  }, [subs.length, activeSub, selectSub]);

  const selectQuality = useCallback(
    (id: number) => {
      const player = hls.current;
      if (!player) return;
      player.currentLevel = id;
      setActiveQuality(id);
    },
    [hls],
  );

  const setSubDelay = useCallback(
    (value: number) => {
      delay.current = Math.max(-30, Math.min(30, Math.round(value * 10) / 10));
      setSubDelayState(delay.current);
      shiftCues();
      // Each title keeps its own subtitle delay.
      const delays = readStored<Delays>(DELAYS_KEY, {});
      if (delay.current)
        delays[contentKey] = { delay: delay.current, at: Date.now() };
      else delete delays[contentKey];
      writeStored(
        DELAYS_KEY,
        Object.fromEntries(
          Object.entries(delays)
            .sort(([, a], [, b]) => b.at - a.at)
            .slice(0, MAX_DELAYS),
        ),
      );
    },
    [shiftCues, contentKey],
  );

  useEffect(() => {
    picked.current = { audio: false, sub: false };
    delay.current = readStored<Delays>(DELAYS_KEY, {})[contentKey]?.delay ?? 0;
    setSubDelayState(delay.current);
  }, [contentKey]);

  // Until the member picks a track, the remembered (or preferred) one wins,
  // re-checked as tracks keep arriving (add-on subtitles load one by one).
  useEffect(() => {
    const choices = readStored<TrackChoices>(CHOICES_KEY, {});
    if (!picked.current.audio && audio.length > 1) {
      const choice = recallTrack(choices, contentKey, "audio");
      const index =
        choice && choice !== "off"
          ? audio.findIndex((t) => matches(t, choice))
          : -1;
      if (index >= 0 && index !== activeAudio) selectAudio(index, false);
    }
    if (!picked.current.sub && subs.length) {
      const choice = recallTrack(choices, contentKey, "sub");
      const index =
        choice === "off"
          ? -1
          : choice
            ? subs.findIndex((t) => matches(t, choice))
            : preferSub
              ? preferSub(subs)
              : null;
      // A remembered track that has not loaded yet waits for the next one.
      const ready =
        index !== null && (index >= 0 || !choice || choice === "off");
      if (ready && index !== activeSub) selectSub(index, false);
    }
  }, [
    audio,
    subs,
    contentKey,
    activeAudio,
    activeSub,
    selectAudio,
    selectSub,
    preferSub,
  ]);

  useEffect(() => {
    const element = video.current as NativeVideo | null;
    if (!element) return;
    let attached: Hls | null = null;
    const attachHls = () => {
      const player = hls.current;
      if (!player || player === attached) return;
      attached = player;
      import("hls.js").then(({ default: H }) => {
        if (attached !== player) return;
        for (const event of [
          H.Events.MANIFEST_PARSED,
          H.Events.AUDIO_TRACKS_UPDATED,
          H.Events.AUDIO_TRACK_SWITCHED,
          H.Events.SUBTITLE_TRACKS_UPDATED,
          H.Events.LEVEL_SWITCHED,
        ])
          player.on(event, refresh);
        refresh();
      });
    };
    const update = () => {
      attachHls();
      refresh();
    };
    const lists = [element.textTracks, element.audioTracks].filter(
      Boolean,
    ) as EventTarget[];
    element.addEventListener("loadedmetadata", update);
    element.addEventListener("canplay", update);
    for (const list of lists) {
      list.addEventListener("addtrack", update);
      list.addEventListener("removetrack", update);
    }
    element.textTracks.addEventListener("change", refresh);
    const cues = () => {
      if (delay.current) shiftCues();
    };
    element.addEventListener("timeupdate", cues);
    update();
    return () => {
      element.removeEventListener("loadedmetadata", update);
      element.removeEventListener("canplay", update);
      for (const list of lists) {
        list.removeEventListener("addtrack", update);
        list.removeEventListener("removetrack", update);
      }
      element.textTracks.removeEventListener("change", refresh);
      element.removeEventListener("timeupdate", cues);
    };
  }, [video, hls, refresh, shiftCues]);

  return {
    audio,
    subs,
    qualities,
    activeAudio,
    activeSub,
    activeQuality,
    subDelay,
    selectAudio,
    selectSub,
    toggleSubs,
    selectQuality,
    setSubDelay,
    refresh,
  };
}
export type TracksController = ReturnType<typeof useTracks>;

function store(key: string, kind: "audio" | "sub", choice: TrackChoice) {
  writeStored(
    CHOICES_KEY,
    rememberTrack(readStored<TrackChoices>(CHOICES_KEY, {}), key, kind, choice),
  );
}
