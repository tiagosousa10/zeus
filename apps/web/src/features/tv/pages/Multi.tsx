import { uiZoom } from "../../../shared/navigation/spatial";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { ApiError, tvAPI, tvKeys } from "../services/data";
import { hasOpenModal, lockDocumentScroll } from "../components/ui";
import { PlaybackRecovery } from "../models/recovery";
import { serializeStart } from "../models/playback-helpers";
import { readStored, writeStored } from "../../../shared/player/storage";
import {
  AREAS,
  LAYOUTS,
  LAYOUT_NAMES,
  SCREENS,
  assign,
  changeLayout,
  close,
  emptySession,
  moveFocus,
  promote,
  visibleScreens,
} from "../models/multi";
import {
  MULTI_LAYOUTS,
  type MultiLayout,
  type MultiSession,
} from "../../../../../../packages/contracts/tv-preferences";
import type { SearchEntry, TVChannel } from "../models/types";

const VOLUME_KEY = "zeus.multi.volume";
const SAVE_DELAY = 600;
const GUIDE_SPAN = 3 * 3_600_000;

type Channel = { id: string; name: string; group?: string };
type ScreenState =
  | { kind: "loading" }
  | { kind: "playing" }
  | { kind: "retrying"; attempt: number; of: number }
  | { kind: "error"; message: string; limit?: boolean };

export default function Multi() {
  const tv = useTV();
  const saved = tv.prefs.multi;
  const [session, setSession] = useState<MultiSession | null>(() => {
    // A channel from the player goes straight to the grid, beside the saved ones.
    if (tv.multiChannel) {
      const base = saved ?? emptySession();
      const at = base.screens.indexOf(tv.multiChannel);
      return at >= 0
        ? { ...base, focus: at }
        : { ...assign(base, 0, tv.multiChannel), focus: 0 };
    }
    return saved?.screens.some(Boolean) ? null : (saved ?? emptySession());
  });
  useEffect(() => {
    tv.stop();
    tv.clearMultiChannel();
    return lockDocumentScroll();
    // Opening the grid replaces whatever played in the main player.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const exit = () => tv.navigate({ section: "live" });
  return (
    <div
      className="tv-multi"
      role="dialog"
      aria-modal="true"
      aria-label="Multi-ecrã"
    >
      {session ? (
        <MultiGrid initial={session} onExit={exit} />
      ) : (
        <MultiEntry
          saved={saved!}
          onStart={(s) => setSession(s)}
          onExit={exit}
        />
      )}
    </div>
  );
}

function useChannelNames() {
  const tv = useTV();
  const index = useQuery({
    queryKey: tvKeys.search(tv.listId, tv.visibility),
    queryFn: ({ signal }) => tvAPI.search(tv.listId, signal),
    staleTime: Infinity,
    retry: false,
  });
  return useMemo(
    () =>
      new Map(
        (index.data ?? [])
          .filter((e: SearchEntry) => e.k === "l")
          .map((e) => [e.id, { id: e.id, name: e.n, group: e.c }]),
      ),
    [index.data],
  );
}

function useScreenLimit() {
  const tv = useTV();
  const q = useQuery({
    queryKey: [...tvKeys.list(tv.listId), "multi"],
    queryFn: ({ signal }) => tvAPI.multi(tv.listId, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return q.data?.screens ?? SCREENS;
}

function LayoutIcon({ layout }: { layout: MultiLayout }) {
  const l = LAYOUTS[layout];
  return (
    <span
      className="tv-multi-layout-icon"
      style={{
        gridTemplateColumns: l.columns,
        gridTemplateRows: l.rows,
        gridTemplateAreas: l.areas,
      }}
      aria-hidden="true"
    >
      {AREAS.slice(0, l.count)
        .split("")
        .map((a) => (
          <i key={a} style={{ gridArea: a }} />
        ))}
    </span>
  );
}

function LayoutPicker({
  value,
  limit,
  onChange,
}: {
  value: MultiLayout;
  limit: number;
  onChange: (layout: MultiLayout) => void;
}) {
  return (
    <div className="tv-multi-layouts" role="radiogroup" aria-label="Layout">
      {MULTI_LAYOUTS.map((layout) => (
        <button
          key={layout}
          role="radio"
          aria-checked={layout === value}
          aria-label={`Layout ${LAYOUT_NAMES[layout]}`}
          title={
            LAYOUTS[layout].count > limit
              ? `${LAYOUT_NAMES[layout]} · a lista permite ${limit}`
              : LAYOUT_NAMES[layout]
          }
          onClick={() => onChange(layout)}
        >
          <LayoutIcon layout={layout} />
        </button>
      ))}
    </div>
  );
}

function MultiEntry({
  saved,
  onStart,
  onExit,
}: {
  saved: MultiSession;
  onStart: (s: MultiSession) => void;
  onExit: () => void;
}) {
  const names = useChannelNames();
  const limit = useScreenLimit();
  const [layout, setLayout] = useState<MultiLayout>(saved.layout);
  const channels = saved.screens
    .slice(0, LAYOUTS[saved.layout].count)
    .filter((id): id is string => !!id)
    .map((id) => names.get(id)?.name ?? "Canal");
  return (
    <div className="tv-multi-entry">
      <header className="tv-multi-bar">
        <strong>Multi-ecrã</strong>
        <span className="tv-multi-grow" />
        <button onClick={onExit}>✕ Sair</button>
      </header>
      <div className="tv-multi-entry-cards">
        <section>
          <span className="tv-eyebrow">ÚLTIMA SESSÃO</span>
          <h2>
            {LAYOUT_NAMES[saved.layout]} · {channels.join(", ")}
          </h2>
          <p>Som no ecrã {saved.focus + 1}.</p>
          <div className="tv-toolbar">
            <button className="tv-primary" onClick={() => onStart(saved)}>
              ▶ Restaurar
            </button>
            <button onClick={() => onStart(emptySession(layout))}>
              Começar vazio
            </button>
          </div>
        </section>
        <section>
          <span className="tv-eyebrow">ESCOLHER LAYOUT</span>
          <LayoutPicker value={layout} limit={limit} onChange={setLayout} />
          <p>
            A tua lista permite até {limit} ecrã{limit === 1 ? "" : "s"} ao
            mesmo tempo.
          </p>
        </section>
      </div>
    </div>
  );
}

function MultiGrid({
  initial,
  onExit,
}: {
  initial: MultiSession;
  onExit: () => void;
}) {
  const tv = useTV();
  const names = useChannelNames();
  const limit = useScreenLimit();
  const [session, setSession] = useState(initial);
  const [volume, setVolume] = useState(() =>
    readStored<number>(VOLUME_KEY, 0.7),
  );
  const [expanded, setExpanded] = useState<number | null>(null);
  const [picker, setPicker] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ screen: number; x: number; y: number }>();
  const layout = LAYOUTS[session.layout];
  const shown = visibleScreens(session, limit);
  const playing = session.screens
    .slice(0, shown)
    .filter((id) => id !== null).length;

  // The last session is kept for the member, written once changes settle.
  const updatePrefs = useRef(tv.updatePrefs);
  updatePrefs.current = tv.updatePrefs;
  const unsaved = useRef<MultiSession | null>(null);
  const save = () => {
    const pending = unsaved.current;
    unsaved.current = null;
    if (pending)
      void updatePrefs
        .current((p) => ({ ...p, multi: pending }))
        .catch(() => {});
  };
  useEffect(() => {
    unsaved.current = session;
    const timer = setTimeout(save, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [session]);
  // Leaving before the delay still keeps the last change.
  useEffect(() => save, []);
  useEffect(() => writeStored(VOLUME_KEY, volume), [volume]);

  const change = (next: MultiSession) => setSession(next);
  const act = {
    focus: (i: number) => change({ ...session, focus: i }),
    promote: (i: number) => change(promote(session, i)),
    close: (i: number) => change(close(session, i)),
    pick: (i: number) => setPicker(i),
    expand: (i: number) => setExpanded((e) => (e === i ? null : i)),
  };

  const state = useRef({ session, shown, expanded, picker, menu });
  state.current = { session, shown, expanded, picker, menu };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (hasOpenModal() || e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.key !== "Escape" &&
        (e.target as HTMLElement).closest("input,select,textarea")
      )
        return;
      const {
        session: s,
        shown: n,
        expanded: x,
        picker: p,
        menu: m,
      } = state.current;
      const key = e.key.toLowerCase();
      let handled = true;
      if (e.key === "Escape") {
        if (m) setMenu(undefined);
        else if (p !== null) setPicker(null);
        else if (x !== null) setExpanded(null);
        else onExit();
      } else if (/^[1-6]$/.test(e.key) && Number(e.key) <= n)
        setSession({ ...s, focus: Number(e.key) - 1 });
      else if (e.key === "ArrowRight" || e.key === "ArrowDown")
        setSession(moveFocus(s, 1, n));
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
        setSession(moveFocus(s, -1, n));
      else if (key === "p") setSession(promote(s, s.focus));
      else if (key === "c") setPicker(s.focus);
      else if (key === "f")
        setExpanded((v) => (v === s.focus ? null : s.focus));
      else if (key === "x") setSession(close(s, s.focus));
      else if (key === "m" || e.key === "ContextMenu") {
        const cell = document.querySelector<HTMLElement>(
          `.tv-multi-cell[data-screen="${s.focus}"]`,
        );
        const r = cell?.getBoundingClientRect();
        if (r) setMenu({ screen: s.focus, x: r.left + 40, y: r.top + 40 });
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  }, [onExit]);

  const openMenu = (screen: number) => (e: MouseEvent) => {
    e.preventDefault();
    setMenu({ screen, x: e.clientX, y: e.clientY });
  };
  return (
    <>
      <header className="tv-multi-bar">
        <strong>Multi-ecrã</strong>
        <small>
          {tv.list?.name} · {playing} de {limit} ligaç
          {limit === 1 ? "ão" : "ões"}
        </small>
        <span className="tv-multi-grow" />
        <LayoutPicker
          value={session.layout}
          limit={limit}
          onChange={(l) => change(changeLayout(session, l))}
        />
        <label className="tv-multi-volume">
          <span aria-hidden="true">🔊</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            aria-label="Volume"
            onChange={(e) => setVolume(Number(e.target.value))}
          />
          <output>{Math.round(volume * 100)}</output>
        </label>
        <button onClick={onExit}>✕ Sair</button>
      </header>
      <div
        className="tv-multi-grid"
        style={{
          gridTemplateColumns: layout.columns,
          gridTemplateRows: layout.rows,
          gridTemplateAreas: layout.areas,
        }}
      >
        {Array.from({ length: layout.count }, (_, i) => {
          const id = session.screens[i];
          const blocked = i >= shown;
          const style = { gridArea: AREAS[i] } as CSSProperties;
          if (blocked)
            return (
              <div
                key={i}
                className="tv-multi-cell is-blocked"
                data-screen={i}
                style={style}
              >
                <p>
                  A tua lista permite {limit} ligaç
                  {limit === 1 ? "ão" : "ões"} ao mesmo tempo.
                </p>
              </div>
            );
          if (!id)
            return (
              <button
                key={i}
                className={`tv-multi-cell is-empty ${session.focus === i ? "is-focus" : ""}`}
                data-screen={i}
                style={style}
                onClick={() => act.pick(i)}
              >
                <b aria-hidden="true">+</b>
                Escolher canal
                <small>ecrã {i + 1}</small>
              </button>
            );
          return (
            <ScreenCell
              key={`${i}:${id}`}
              screen={i}
              channel={names.get(id) ?? { id, name: "Canal" }}
              focused={session.focus === i}
              expanded={expanded === i}
              volume={volume}
              style={style}
              onFocus={() => act.focus(i)}
              onMenu={openMenu(i)}
              onPromote={() => act.promote(i)}
              onPick={() => act.pick(i)}
              onExpand={() => act.expand(i)}
              onClose={() => act.close(i)}
            />
          );
        })}
      </div>
      {shown < layout.count && (
        <p className="tv-multi-limit" role="status">
          ⓘ A tua lista permite{" "}
          <b>
            {limit} ligaç
            {limit === 1 ? "ão" : "ões"}
          </b>{" "}
          ao mesmo tempo. Fecha um ecrã para abrir outro.
        </p>
      )}
      {menu && (
        <ScreenMenu
          {...menu}
          hasChannel={!!session.screens[menu.screen]}
          onClose={() => setMenu(undefined)}
          onAction={(action) => {
            setMenu(undefined);
            if (action === "focus") act.focus(menu.screen);
            else act[action](menu.screen);
          }}
        />
      )}
      {picker !== null && (
        <ChannelPicker
          screen={picker}
          session={session}
          onClose={() => setPicker(null)}
          onChoose={(channel) => {
            setPicker(null);
            change({ ...assign(session, picker, channel.id), focus: picker });
          }}
        />
      )}
    </>
  );
}

function ScreenMenu({
  x,
  y,
  hasChannel,
  onClose,
  onAction,
}: {
  x: number;
  y: number;
  hasChannel: boolean;
  onClose: () => void;
  onAction: (action: "focus" | "promote" | "pick" | "expand" | "close") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);
  const items = [
    ["focus", "🔊 Ouvir este ecrã", "1–6"],
    ["promote", "★ Tornar principal", "P"],
    ["pick", "⇄ Trocar canal", "C"],
    ["expand", "⤢ Ecrã inteiro", "F"],
    ["close", "✕ Fechar ecrã", "X"],
  ] as const;
  return (
    <div
      ref={ref}
      className="tv-multi-menu"
      role="menu"
      style={{
        left: Math.min(x, innerWidth - 240) / uiZoom(),
        top: Math.min(y, innerHeight - 240) / uiZoom(),
      }}
    >
      {items
        .filter(([action]) => hasChannel || action === "pick")
        .map(([action, label, key]) => (
          <button key={action} role="menuitem" onClick={() => onAction(action)}>
            {label}
            <kbd>{key}</kbd>
          </button>
        ))}
    </div>
  );
}

function useNowPlaying(channelId: string) {
  const tv = useTV();
  const [now] = useState(() => Date.now());
  const q = useQuery({
    queryKey: [
      "tv",
      tv.listId,
      "multi-guide",
      channelId,
      Math.floor(now / 600_000),
    ],
    queryFn: ({ signal }) =>
      tvAPI.channelGuide(
        tv.listId,
        channelId,
        now - GUIDE_SPAN,
        now + GUIDE_SPAN,
        signal,
      ),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const at = Date.now();
  return q.data?.find((p) => p.start <= at && p.stop > at);
}

function ScreenCell({
  screen,
  channel,
  focused,
  expanded,
  volume,
  style,
  onFocus,
  onMenu,
  onPromote,
  onPick,
  onExpand,
  onClose,
}: {
  screen: number;
  channel: Channel;
  focused: boolean;
  expanded: boolean;
  volume: number;
  style: CSSProperties;
  onFocus: () => void;
  onMenu: (e: MouseEvent) => void;
  onPromote: () => void;
  onPick: () => void;
  onExpand: () => void;
  onClose: () => void;
}) {
  const tv = useTV();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<ScreenState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [recovery] = useState(
    () => new PlaybackRecovery(() => setAttempt((a) => a + 1)),
  );
  useEffect(() => () => recovery.dispose(), [recovery]);
  const programme = useNowPlaying(channel.id);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.muted = !focused;
    v.volume = volume;
  }, [focused, volume]);

  useEffect(() => {
    const v = video.current!;
    let disposed = false,
      failed = false,
      token: string | undefined,
      destroy = () => {};
    const controller = new AbortController();
    const stop = () => {
      if (token) void tvAPI.stop(token).catch(() => {});
      token = undefined;
    };
    // Armed when this screen's start leaves the queue, so six screens do not time out waiting.
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let paced: ReturnType<typeof setTimeout> | undefined;
    function fail() {
      if (disposed || failed) return;
      failed = true;
      clearTimeout(watchdog);
      controller.abort();
      destroy();
      destroy = () => {};
      v.removeAttribute("src");
      v.load();
      stop();
      if (recovery.fail())
        setState({
          kind: "retrying",
          attempt: recovery.count,
          of: recovery.attempts,
        });
      else setState({ kind: "error", message: "Sem sinal deste canal." });
    }
    const waiting = () => {
      if (disposed || failed) return;
      clearTimeout(watchdog);
      watchdog = setTimeout(fail, 20000);
    };
    let last = -1;
    const progress = () => {
      if (disposed || failed || v.paused || v.currentTime <= last) return;
      last = v.currentTime;
      clearTimeout(watchdog);
      recovery.playing();
      setState((s) => (s.kind === "playing" ? s : { kind: "playing" }));
    };
    v.addEventListener("waiting", waiting);
    v.addEventListener("stalled", waiting);
    v.addEventListener("timeupdate", progress);
    void serializeStart(async () => {
      if (disposed) return;
      watchdog = setTimeout(fail, 15000);
      const s = await tvAPI.start(
        tv.listId,
        { section: "live", id: channel.id },
        controller.signal,
        { screen },
      );
      if (disposed || failed) {
        await tvAPI.stop(s.token).catch(() => {});
        return;
      }
      token = s.token;
      if (!s.url.startsWith("/api/iptv/play/"))
        throw new Error("Endereço de reprodução inválido.");
      if (s.type === "hls") {
        const { default: Hls } = await import("hls.js");
        if (disposed || failed) return;
        if (!Hls.isSupported()) v.src = s.url;
        else {
          const h = new Hls({ capLevelToPlayerSize: true });
          destroy = () => h.destroy();
          h.on(Hls.Events.ERROR, (_, d) => {
            if (d.fatal) fail();
          });
          h.loadSource(s.url);
          h.attachMedia(v);
        }
      } else if (s.type === "mpegts") {
        const { default: m } = await import("mpegts.js");
        if (disposed || failed) return;
        const p = m.createPlayer({ type: "mpegts", isLive: true, url: s.url });
        destroy = () => {
          p.unload();
          p.detachMediaElement();
          p.destroy();
        };
        p.on(m.Events.ERROR, () => fail());
        p.attachMediaElement(v);
        p.load();
      } else v.src = s.url;
      void v.play().catch(() => {});
    }).catch((e: unknown) => {
      if (disposed) return;
      // Pacing protects the provider: this screen waits its turn without spending a retry.
      if (e instanceof ApiError && e.code === "rate_limited") {
        clearTimeout(watchdog);
        paced = setTimeout(
          () => setAttempt((a) => a + 1),
          (e.retryAfter ?? 1) * 1000,
        );
        return;
      }
      if (e instanceof ApiError && e.status === 429) {
        failed = true;
        clearTimeout(watchdog);
        setState({ kind: "error", message: e.message, limit: true });
      } else fail();
    });
    const leave = () => stop();
    window.addEventListener("pagehide", leave);
    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(paced);
      clearTimeout(watchdog);
      v.removeEventListener("waiting", waiting);
      v.removeEventListener("stalled", waiting);
      v.removeEventListener("timeupdate", progress);
      window.removeEventListener("pagehide", leave);
      destroy();
      v.removeAttribute("src");
      v.load();
      stop();
    };
  }, [tv.listId, channel.id, screen, attempt, recovery]);

  const retry = () => {
    recovery.reset();
    setState({ kind: "loading" });
    setAttempt((a) => a + 1);
  };
  const share =
    programme &&
    Math.min(
      1,
      Math.max(
        0,
        (Date.now() - programme.start) / (programme.stop - programme.start),
      ),
    );
  return (
    <div
      className={`tv-multi-cell ${focused ? "is-focus" : ""} ${expanded ? "is-expanded" : ""}`}
      data-screen={screen}
      style={style}
      onClick={onFocus}
      onDoubleClick={onExpand}
      onContextMenu={onMenu}
    >
      <video ref={video} playsInline muted={!focused} />
      <span className="tv-multi-number">{screen + 1}</span>
      {focused && <span className="tv-multi-sound">🔊 Som</span>}
      <div className="tv-multi-tools" onClick={(e) => e.stopPropagation()}>
        <button
          aria-label={`Tornar principal o ecrã ${screen + 1}`}
          title="Tornar principal (P)"
          onClick={onPromote}
        >
          ★
        </button>
        <button
          aria-label={`Trocar canal do ecrã ${screen + 1}`}
          title="Trocar canal (C)"
          onClick={onPick}
        >
          ⇄
        </button>
        <button
          aria-label={
            expanded
              ? "Voltar à grelha"
              : `Ecrã inteiro para o ecrã ${screen + 1}`
          }
          title="Ecrã inteiro (F)"
          onClick={onExpand}
        >
          {expanded ? "⤡" : "⤢"}
        </button>
        <button
          aria-label={`Fechar o ecrã ${screen + 1}`}
          title="Fechar (X)"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className="tv-multi-info">
        <strong>{channel.name}</strong>
        <small>{programme?.title ?? channel.group}</small>
        {share !== undefined && (
          <progress aria-hidden="true" value={share} max={1} />
        )}
      </div>
      {state.kind !== "playing" && (
        <div className="tv-multi-state" role="status">
          {state.kind === "loading" ? (
            <span className="tv-multi-spinner" aria-label="A carregar" />
          ) : state.kind === "retrying" ? (
            <p>
              <b>A religar…</b>
              tentativa {state.attempt} de {state.of}
            </p>
          ) : (
            <p>
              <b>{state.message}</b>
              <span className="tv-toolbar">
                <button onClick={retry}>Tentar de novo</button>
                <button onClick={onPick}>Trocar</button>
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const plain = (v: string) =>
  v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-PT");

function ChannelPicker({
  screen,
  session,
  onClose,
  onChoose,
}: {
  screen: number;
  session: MultiSession;
  onClose: () => void;
  onChoose: (channel: Channel) => void;
}) {
  const tv = useTV();
  const names = useChannelNames();
  const categories =
    tv.summary?.sections.live?.categories.filter((c) => !c.hidden) ?? [];
  const groups = [
    { id: "__fav", name: "★ Favoritos" },
    { id: "__recent", name: "Recentes" },
    ...categories.map((c) => ({ id: c.id, name: c.name })),
  ];
  const [group, setGroup] = useState(categories[0]?.id ?? "__fav");
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const page = useQuery({
    queryKey: tvKeys.page(tv.listId, "live", group, 0, tv.visibility),
    queryFn: ({ signal }) =>
      tvAPI.page<TVChannel>(tv.listId, "live", group, 0, signal),
    enabled: !text.trim(),
    retry: false,
  });
  const where = (id: string) => {
    const at = session.screens.indexOf(id);
    return at >= 0 && at !== screen ? `no ecrã ${at + 1}` : "";
  };
  const term = plain(text.trim());
  const list: (Channel & { number?: number })[] = term
    ? [...names.values()]
        .filter((c) => plain(c.name).includes(term))
        .slice(0, 60)
    : (page.data?.items ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        number: c.number,
        group: "",
      }));
  return (
    <aside
      className="tv-multi-picker"
      aria-label={`Canal para o ecrã ${screen + 1}`}
    >
      <header>
        <h2>Canal para o ecrã {screen + 1}</h2>
        <button aria-label="Fechar" onClick={onClose}>
          ✕
        </button>
      </header>
      <input
        ref={input}
        type="search"
        value={text}
        placeholder="⌕ Procurar canal"
        aria-label="Procurar canal"
        onChange={(e) => setText(e.target.value)}
      />
      {!term && (
        <div className="tv-toolbar">
          {groups.map((g) => (
            <button
              key={g.id}
              aria-pressed={group === g.id}
              onClick={() => setGroup(g.id)}
            >
              {g.name}
            </button>
          ))}
        </div>
      )}
      <ul>
        {list.map((c) => (
          <li key={c.id}>
            <button onClick={() => onChoose(c)}>
              <i>{c.number ?? c.name.slice(0, 2)}</i>
              <span>
                {c.name}
                {c.group && <small>{c.group}</small>}
              </span>
              <em>{where(c.id)}</em>
            </button>
          </li>
        ))}
        {!term && page.isPending && (
          <li className="tv-multi-note">A carregar…</li>
        )}
        {list.length === 0 && (term || page.isSuccess) && (
          <li className="tv-multi-note">Sem canais.</li>
        )}
      </ul>
    </aside>
  );
}
