import { uiZoom } from "../navigation/spatial";
import { clock } from "../models/settings";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Icon } from "./icons";
import {
  ASPECTS,
  ASPECT_NAMES,
  SLEEP_MINUTES,
  SPEEDS,
  aspectStyle,
  formatTime,
  qualityLabel,
} from "./models";
import {
  formatDelay,
  parentMenu,
  type Menu,
  type PlayerController,
} from "./usePlayer";
import type { TracksController } from "./useTracks";
import {
  LIMITS,
  PRESET_NAMES,
  SUBTITLE_COLORS,
  SUBTITLE_PRESETS,
  matchingPreset,
  subtitleStyle,
  subtitleVariables,
  type SubtitlePreset,
  type SubtitleStyle,
} from "./subtitles";
import { useMemberState } from "../hooks/session";
import {
  ONLINE_LANGUAGES,
  fitsVideo,
  onlineLabel,
  preferredLanguages,
  rankSubtitles,
  searchSubtitles,
  useOnlineSubtitles,
  useVideoFps,
  type OnlineSubtitleQuery,
} from "./online";
import "./player.css";

export type Chapter = { start: number; title: string };
export interface ChromeProps {
  player: PlayerController;
  tracks: TracksController;
  host: RefObject<HTMLDivElement | null>;
  video: RefObject<HTMLVideoElement | null>;
  title: string;
  subtitle?: ReactNode;
  leading?: ReactNode;
  badges?: ReactNode;
  onBack: () => void;
  backLabel?: string;
  /** Stops playback; omitted when going back already stops it. */
  onClose?: () => void;
  chapters?: Chapter[];
  /** Live programme instead of a seekbar. */
  programme?: { start: number; stop: number } | null;
  /** Lets the member search OpenSubtitles for this video. */
  online?: OnlineSubtitleQuery;
  /** Buttons placed before Subtitles (episodes, next, record, channels…). */
  actions?: ReactNode;
  /** Secondary actions grouped under «Mais», which also takes the floating window. */
  more?: MoreAction[];
  /** Centered overlays: loading, error. */
  status?: ReactNode;
  /** Cards and side panels (up next, channel list). */
  aside?: ReactNode;
  /** Extra rows; a function is re-read every second while the panel is open. */
  info?: [string, string][] | (() => [string, string][]);
  tv?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Shrinks the player into a corner card while the module stays usable. */
  mini?: {
    corner: Corner;
    /** Sits inside a page slot (preview) instead of floating in a corner. */
    inline?: boolean;
    onCorner: (corner: Corner) => void;
    onExpand: () => void;
    onClose: () => void;
  };
  children: ReactNode;
}
export type Corner = "br" | "bl" | "tr" | "tl";
export type MoreAction = {
  label: string;
  icon: string;
  onClick: () => void;
  pressed?: boolean;
  record?: boolean;
};

export function PlayerChrome(props: ChromeProps) {
  const { player, host, chapters = [], tv = false } = props;
  const visible = player.visible;
  const trigger = useRef<HTMLElement | null>(null);
  const touch = useRef(false);
  const openedMenu = useRef(player.menu);
  // Closing a menu returns focus to the control that opened it.
  useEffect(() => {
    if (openedMenu.current && !player.menu) trigger.current?.focus();
    if (!openedMenu.current && player.menu && !trigger.current)
      trigger.current =
        host.current?.querySelector<HTMLElement>("[data-menu=settings]") ??
        null;
    openedMenu.current = player.menu;
  }, [player.menu, host]);
  // Keyboard focus moves into the player so Space/Enter never reach the page below.
  useEffect(() => {
    if (!props.mini) host.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fit = aspectStyle(player.aspect);
  const chapter = [...chapters]
    .reverse()
    .find((c) => c.start <= player.current);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const mini = props.mini;
  const member = useMemberState();
  const subStyle = subtitleStyle(member.state.preferences);
  const onlineSubs = useOnlineSubtitles(
    props.video,
    props.tracks,
    props.online,
  );
  const fps = useVideoFps(props.video);
  // Subtitles rise above the controls while they show.
  const footer = useRef<HTMLElement>(null);
  const [bar, setBar] = useState(0);
  useEffect(() => {
    const element = footer.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setBar(
        (element.offsetParent?.clientHeight ?? 0) - element.offsetTop + 16,
      ),
    );
    observer.observe(element);
    if (element.offsetParent) observer.observe(element.offsetParent);
    return () => observer.disconnect();
  }, [mini]);
  return (
    <div
      ref={host}
      className={`zp ${tv ? "zp--tv" : ""} ${visible ? "" : "is-idle"} ${mini ? "zp--mini" : ""} ${mini?.inline ? "zp--inline" : ""} ${props.className ?? ""}`}
      data-corner={mini?.corner}
      style={
        {
          ...subtitleVariables(subStyle),
          ...props.style,
          "--zp-fit": fit.objectFit,
          "--zp-ratio": fit.aspectRatio ?? "auto",
          "--zp-bar": `${bar}px`,
          ...(mini && (offset.x || offset.y)
            ? { transform: `translate(${offset.x}px, ${offset.y}px)` }
            : {}),
        } as React.CSSProperties
      }
      onPointerDown={(event) => {
        if (!mini || (event.target as HTMLElement).closest("button")) return;
        if (mini.inline) {
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, moved: false };
      }}
      onPointerMoveCapture={(event) => {
        const start = drag.current;
        if (!mini || mini.inline || !start) return;
        const x = event.clientX - start.x,
          y = event.clientY - start.y;
        if (Math.abs(x) + Math.abs(y) > 4) start.moved = true;
        // With the interface zoomed, pointer pixels are larger than CSS pixels.
        if (start.moved) setOffset({ x: x / uiZoom(), y: y / uiZoom() });
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        drag.current = null;
        if (!mini || !start) return;
        setOffset({ x: 0, y: 0 });
        // A drag snaps to the nearest corner; a plain click opens the player.
        if (start.moved)
          mini.onCorner(
            `${event.clientY < innerHeight / 2 ? "t" : "b"}${event.clientX < innerWidth / 2 ? "l" : "r"}` as Corner,
          );
        else mini.onExpand();
      }}
      onClickCapture={(event) => {
        const menuButton = (event.target as HTMLElement).closest<HTMLElement>(
          "[data-menu]",
        );
        if (menuButton) trigger.current = menuButton;
      }}
      data-aspect={player.aspect}
      onPointerMove={player.wake}
      onFocusCapture={player.wake}
      aria-label="Leitor de vídeo"
      role="region"
      tabIndex={-1}
    >
      <button
        className="zp-skip"
        aria-label="Controlos do leitor"
        aria-expanded={visible}
        onClick={visible ? player.hide : player.wake}
      >
        Controlos
      </button>
      <div
        className="zp-surface"
        onPointerDown={(event) => {
          touch.current = event.pointerType === "touch";
        }}
        onClick={(event) => {
          if (
            event.target === event.currentTarget ||
            event.target instanceof HTMLVideoElement
          )
            player.surfaceClick(touch.current);
        }}
        onDoubleClick={() => player.surfaceDoubleClick(touch.current)}
        onWheel={(event) => player.surfaceWheel(event.deltaY)}
      >
        {props.children}
      </div>
      <div className="zp-shade" aria-hidden="true" />
      {mini && <MiniControls player={player} title={props.title} {...mini} />}
      {mini && props.status}
      {!mini && (
        <>
          <header
            className="zp-top zp-ui"
            inert={!visible}
            onPointerEnter={() => player.setHovering(true)}
            onPointerLeave={() => player.setHovering(false)}
          >
            <button
              className="zp-ib"
              aria-label={props.backLabel ?? "Voltar"}
              title={props.backLabel ?? "Voltar"}
              onClick={props.onBack}
            >
              <Icon name="back" />
            </button>
            {props.leading}
            <div className="zp-title">
              <strong>{props.title}</strong>
              {props.subtitle && <span>{props.subtitle}</span>}
            </div>
            <div className="zp-badges">
              {props.badges}
              {player.sleep && (
                <span className="zp-badge">
                  {player.sleep === "end"
                    ? "Pára no fim"
                    : `Pára às ${clock(player.sleep.endsAt)}`}
                </span>
              )}
              {qualityLabel(player.videoSize.height) && (
                <span className="zp-badge">
                  {qualityLabel(player.videoSize.height)}
                </span>
              )}
            </div>
            {props.onClose && (
              <button
                className="zp-ib"
                aria-label="Fechar"
                title="Fechar"
                onClick={props.onClose}
              >
                <Icon name="close" />
              </button>
            )}
          </header>
          {props.status}
          {props.aside}
          {player.menu && (
            <MenuPanel
              onlineSubs={onlineSubs}
              fps={fps}
              {...props}
              menu={player.menu}
              chapterTitle={chapter?.title}
            />
          )}
          <footer
            ref={footer}
            className="zp-bottom zp-ui"
            inert={!visible}
            onPointerEnter={() => player.setHovering(true)}
            onPointerLeave={() => player.setHovering(false)}
          >
            {props.programme !== undefined ? (
              <ProgrammeBar programme={props.programme} />
            ) : (
              <Seekbar player={player} chapters={chapters} />
            )}
            <div className="zp-row">
              {!player.live && (
                <button
                  className="zp-ib zp-ib--big"
                  aria-label={player.paused ? "Reproduzir" : "Pausar"}
                  title="Reproduzir/Pausa (Espaço, K)"
                  onClick={player.toggle}
                >
                  <Icon name={player.paused ? "play" : "pause"} />
                </button>
              )}
              {player.live && player.zap && (
                <>
                  <button
                    className="zp-ib"
                    aria-label="Canal anterior"
                    title="Canal anterior (↑)"
                    onClick={() => player.zap?.(-1)}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    className="zp-ib"
                    aria-label="Canal seguinte"
                    title="Canal seguinte (↓)"
                    onClick={() => player.zap?.(1)}
                  >
                    <Icon name="down" />
                  </button>
                </>
              )}
              {!player.live && (
                <>
                  <button
                    className="zp-ib"
                    aria-label="Recuar 10 segundos"
                    title="Recuar (←, J)"
                    onClick={() => player.seekBy(-10)}
                  >
                    <Icon name="back10" />
                  </button>
                  <button
                    className="zp-ib"
                    aria-label="Avançar 10 segundos"
                    title="Avançar (→, L)"
                    onClick={() => player.seekBy(10)}
                  >
                    <Icon name="forward10" />
                  </button>
                </>
              )}

              <div className="zp-vol">
                <button
                  className="zp-ib"
                  aria-label={player.muted ? "Activar som" : "Silenciar"}
                  title="Som (M)"
                  onClick={player.toggleMute}
                >
                  <Icon
                    name={
                      player.muted || player.volume === 0 ? "mute" : "volume"
                    }
                  />
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  aria-label="Volume"
                  value={player.muted ? 0 : player.volume}
                  style={
                    {
                      "--zp-fill": `${(player.muted ? 0 : player.volume) * 100}%`,
                    } as React.CSSProperties
                  }
                  onChange={(event) =>
                    player.setVolume(Number(event.target.value))
                  }
                />
              </div>
              {player.live ? (
                <span className="zp-time zp-time--clock">
                  {clock(Date.now())}
                </span>
              ) : (
                player.duration > 0 && (
                  <button
                    className="zp-time"
                    title="Alternar tempo restante"
                    onClick={() => player.setShowRemaining((old) => !old)}
                  >
                    {player.showRemaining
                      ? `−${formatTime(Math.max(0, player.duration - player.current))}`
                      : `${formatTime(player.current)} / ${formatTime(player.duration)}`}
                  </button>
                )
              )}
              {chapter && <span className="zp-chapter">{chapter.title}</span>}
              <span className="zp-grow" />
              {props.actions}
              <MenuButton
                player={player}
                menu="subs"
                label="Legendas"
                title="Legendas (C)"
                icon="subs"
              />
              <MenuButton
                player={player}
                menu="audio"
                label="Áudio"
                icon="audio"
              />
              <MenuButton
                player={player}
                menu="settings"
                label="Definições do leitor"
                icon="settings"
              />
              {props.more && (
                <MenuButton
                  player={player}
                  menu="more"
                  label="Mais"
                  icon="more"
                />
              )}
              {!props.more && document.pictureInPictureEnabled && (
                <button
                  className="zp-ib"
                  aria-label={
                    player.pip ? "Sair da janela flutuante" : "Janela flutuante"
                  }
                  aria-pressed={player.pip}
                  title="Janela flutuante"
                  onClick={() => void player.togglePip()}
                >
                  <Icon name="pip" />
                </button>
              )}
              <button
                className="zp-ib"
                aria-label={
                  player.fullscreen ? "Sair do ecrã inteiro" : "Ecrã inteiro"
                }
                title="Ecrã inteiro (F)"
                onClick={player.toggleFullscreen}
              >
                <Icon name={player.fullscreen ? "exitFull" : "full"} />
              </button>
            </div>
          </footer>
        </>
      )}
      <p className={`zp-osd ${player.osd ? "is-on" : ""}`} role="status">
        {player.osd}
      </p>
    </div>
  );
}

function MiniControls({
  player,
  title,
  onExpand,
  onClose,
}: {
  player: PlayerController;
  title: string;
  onExpand: () => void;
  onClose: () => void;
}) {
  return (
    <div className="zp-mini-ui">
      <div className="zp-row">
        {player.live && (
          <span className="zp-badge zp-badge--live">Em direto</span>
        )}
        <span className="zp-grow" />
        <button
          className="zp-ib"
          aria-label="Fechar"
          title="Fechar"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div>
        <div className="zp-row">
          <strong>{title}</strong>
          <span className="zp-grow" />
          {!player.live && (
            <button
              className="zp-ib"
              aria-label={player.paused ? "Reproduzir" : "Pausar"}
              onClick={player.toggle}
            >
              <Icon name={player.paused ? "play" : "pause"} />
            </button>
          )}
          <button
            className="zp-ib"
            aria-label={player.muted ? "Activar som" : "Silenciar"}
            onClick={player.toggleMute}
          >
            <Icon name={player.muted ? "mute" : "volume"} />
          </button>
          <button
            className="zp-ib"
            aria-label="Abrir leitor"
            title="Abrir leitor"
            onClick={onExpand}
          >
            <Icon name="full" />
          </button>
        </div>
        {!player.live && player.duration > 0 && (
          <div className="zp-rail">
            <i
              className="zp-played"
              style={{ width: `${(player.current / player.duration) * 100}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function MenuButton({
  player,
  menu,
  label,
  title,
  icon,
}: {
  player: PlayerController;
  menu: Menu;
  label: string;
  title?: string;
  icon: string;
}) {
  const open =
    player.menu === menu ||
    (menu === "settings" &&
      ["speed", "aspect", "quality", "sleep"].includes(player.menu ?? ""));
  return (
    <button
      className={`zp-ib ${open ? "is-on" : ""}`}
      aria-label={label}
      title={title ?? label}
      aria-expanded={open}
      data-menu={menu}
      onClick={() => player.openMenu(open ? null : menu)}
    >
      <Icon name={icon} />
    </button>
  );
}

function Seekbar({
  player,
  chapters,
}: {
  player: PlayerController;
  chapters: Chapter[];
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = useRef(false);
  const { duration } = player;
  const position = drag ?? Math.min(player.current, duration);
  const percent = (time: number) => (duration ? (time / duration) * 100 : 0);
  const tip = drag ?? preview;
  const tipChapter =
    tip !== null
      ? [...chapters].reverse().find((c) => c.start <= tip)
      : undefined;
  return (
    <div
      className="zp-seek"
      onPointerMove={(event) => {
        if (!duration) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        setPreview(
          Math.max(
            0,
            Math.min(1, (event.clientX - bounds.left) / bounds.width),
          ) * duration,
        );
      }}
      onPointerLeave={() => setPreview(null)}
    >
      <div className="zp-rail">
        {player.buffered.map((range) => (
          <i
            key={range.start}
            className="zp-buf"
            style={{
              left: `${percent(range.start)}%`,
              width: `${percent(range.end - range.start)}%`,
            }}
          />
        ))}
        {preview !== null && (
          <i className="zp-ghost" style={{ width: `${percent(preview)}%` }} />
        )}
        <i className="zp-played" style={{ width: `${percent(position)}%` }} />
        {chapters
          .filter((c) => c.start > 0 && c.start < duration)
          .map((c) => (
            <span
              key={c.start}
              className="zp-chap"
              style={{ left: `${percent(c.start)}%` }}
            />
          ))}
        <span className="zp-knob" style={{ left: `${percent(position)}%` }} />
      </div>
      {tip !== null && duration > 0 && (
        <span
          className="zp-tip"
          style={{ left: `clamp(40px, ${percent(tip)}%, calc(100% - 40px))` }}
        >
          <b>{formatTime(tip)}</b>
          {tipChapter && tipChapter.title}
        </span>
      )}
      <input
        type="range"
        min="0"
        max={duration || 1}
        step="0.1"
        value={position}
        disabled={!duration}
        aria-label="Posição no vídeo"
        aria-valuetext={`${formatTime(position)} de ${formatTime(duration)}`}
        onPointerDown={() => {
          dragging.current = true;
          setDrag(position);
        }}
        onPointerUp={(event) => {
          dragging.current = false;
          player.seekTo(Number(event.currentTarget.value));
          setDrag(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setDrag(null);
        }}
        onLostPointerCapture={() => {
          dragging.current = false;
          setDrag(null);
        }}
        onChange={(event) => {
          const value = Number(event.target.value);
          // A pointer drag only previews; keyboard changes seek immediately.
          if (dragging.current) setDrag(value);
          else player.seekTo(value);
        }}
      />
    </div>
  );
}

function ProgrammeBar({
  programme,
}: {
  programme: { start: number; stop: number } | null;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  if (!programme) return <div className="zp-epg" />;
  const ratio = Math.max(
    0,
    Math.min(1, (now - programme.start) / (programme.stop - programme.start)),
  );
  return (
    <div className="zp-epg">
      <span>{clock(programme.start)}</span>
      <div
        className="zp-rail"
        role="progressbar"
        aria-label="Progresso do programa"
        aria-valuenow={Math.round(ratio * 100)}
      >
        <i className="zp-played" style={{ width: `${ratio * 100}%` }} />
      </div>
      <span>{clock(programme.stop)}</span>
      <b>
        {Math.max(0, Math.round((programme.stop - now) / 60000))} min restantes
      </b>
    </div>
  );
}

function Option({
  children,
  value,
  selected,
  chevron,
  onClick,
  hint,
  icon,
  className = "",
}: {
  children: ReactNode;
  value?: ReactNode;
  selected?: boolean;
  chevron?: boolean;
  hint?: ReactNode;
  /** Leads the row instead of the selection tick. */
  icon?: string;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`zp-opt ${selected ? "is-sel" : ""} ${className}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      <span className="zp-chk">
        {icon ? <Icon name={icon} /> : selected && <Icon name="check" />}
      </span>
      <span className="zp-opt__t">
        {children}
        {hint && <small>{hint}</small>}
      </span>
      {value !== undefined && <span className="zp-opt__v">{value}</span>}
      {chevron && (
        <span className="zp-opt__c">
          <Icon name="chevron" />
        </span>
      )}
    </button>
  );
}

const MENU_TITLES: Record<Menu, string> = {
  settings: "Definições",
  speed: "Velocidade",
  aspect: "Aspecto",
  quality: "Qualidade",
  sleep: "Temporizador",
  subs: "Legendas",
  subStyle: "Estilo das legendas",
  online: "Legendas online",
  audio: "Áudio",
  info: "Informação técnica",
  keys: "Atalhos",
  more: "Mais",
};
const speedName = (value: number) =>
  value === 1 ? "Normal" : `${String(value).replace(".", ",")}×`;

type OnlineController = ReturnType<typeof useOnlineSubtitles>;
function MenuPanel(
  props: ChromeProps & {
    menu: Menu;
    chapterTitle?: string;
    onlineSubs: OnlineController;
    fps?: number;
  },
) {
  const { player, tracks, menu } = props;
  const root = useRef<HTMLElement>(null);
  const parent = parentMenu(menu);
  const sub = parent === "settings";
  // A menu closed under the pointer never sends pointerleave, which would pin the controls.
  const { setHovering } = player;
  useEffect(() => () => setHovering(false), [setHovering]);
  useEffect(() => {
    root.current
      ?.querySelector<HTMLButtonElement>(".zp-opt, .zp-step button")
      ?.focus({ preventScroll: true });
  }, [menu]);
  const pick = (action: () => void) => () => {
    action();
    player.setMenu(sub ? "settings" : null);
  };
  return (
    <section
      ref={root}
      className={`zp-menu zp-ui zp-menu--${menu}`}
      role="region"
      aria-label={MENU_TITLES[menu]}
      onPointerEnter={() => player.setHovering(true)}
      onPointerLeave={() => player.setHovering(false)}
    >
      <header>
        {parent && (
          <button
            className="zp-ib zp-ib--sm"
            aria-label={
              parent === "settings"
                ? "Voltar às definições"
                : "Voltar às legendas"
            }
            onClick={() => player.setMenu(parent)}
          >
            <Icon name="back" />
          </button>
        )}
        <strong>{MENU_TITLES[menu]}</strong>
        <button
          className="zp-ib zp-ib--sm"
          aria-label="Fechar menu"
          onClick={() => player.setMenu(null)}
        >
          <Icon name="close" />
        </button>
      </header>
      {menu === "settings" && (
        <>
          {!player.live && (
            <Option
              value={speedName(player.speed)}
              chevron
              onClick={() => player.setMenu("speed")}
            >
              Velocidade
            </Option>
          )}
          <Option
            value={ASPECT_NAMES[player.aspect]}
            chevron
            onClick={() => player.setMenu("aspect")}
          >
            Aspecto
          </Option>
          {tracks.qualities.length > 1 && (
            <Option
              value={
                tracks.activeQuality < 0
                  ? `Auto${player.videoSize.height ? ` · ${qualityLabel(player.videoSize.height)}` : ""}`
                  : tracks.qualities[tracks.activeQuality]?.label
              }
              chevron
              onClick={() => player.setMenu("quality")}
            >
              Qualidade
            </Option>
          )}
          <Option
            value={
              player.sleep === null
                ? "Desligado"
                : player.sleep === "end"
                  ? "No fim"
                  : "Ligado"
            }
            chevron
            onClick={() => player.setMenu("sleep")}
          >
            Temporizador
          </Option>
          <div className="zp-sep" />
          <Option onClick={pick(() => player.screenshot(props.title))}>
            Captura de ecrã
          </Option>
          <Option value={<kbd>I</kbd>} onClick={() => player.setMenu("info")}>
            Informação técnica
          </Option>
          <Option value={<kbd>?</kbd>} onClick={() => player.setMenu("keys")}>
            Atalhos de teclado
          </Option>
        </>
      )}
      {menu === "speed" &&
        SPEEDS.map((value) => (
          <Option
            key={value}
            selected={player.speed === value}
            onClick={pick(() => player.setSpeed(value))}
          >
            {speedName(value)}
          </Option>
        ))}
      {menu === "aspect" &&
        ASPECTS.map((value) => (
          <Option
            key={value}
            selected={player.aspect === value}
            onClick={pick(() => player.cycleAspect(value))}
          >
            {ASPECT_NAMES[value]}
          </Option>
        ))}
      {menu === "quality" && (
        <>
          <Option
            selected={tracks.activeQuality < 0}
            onClick={pick(() => tracks.selectQuality(-1))}
          >
            Automática
          </Option>
          {tracks.qualities.map((q) => (
            <Option
              key={q.id}
              selected={tracks.activeQuality === q.id}
              onClick={pick(() => tracks.selectQuality(q.id))}
            >
              {q.label}
            </Option>
          ))}
        </>
      )}
      {menu === "sleep" && (
        <>
          <Option
            selected={player.sleep === null}
            onClick={pick(() => player.startSleep(null))}
          >
            Desligado
          </Option>
          {SLEEP_MINUTES.map((minutes) => (
            <Option
              key={minutes}
              onClick={pick(() => player.startSleep(minutes))}
            >
              {minutes < 60 ? `${minutes} min` : `${minutes / 60} h`}
            </Option>
          ))}
          {!player.live && (
            <Option
              selected={player.sleep === "end"}
              onClick={pick(() => player.startSleep("end"))}
            >
              No fim deste vídeo
            </Option>
          )}
        </>
      )}
      {menu === "subs" && (
        <>
          <Option
            selected={tracks.activeSub < 0}
            onClick={() => tracks.selectSub(-1)}
          >
            Desligadas
          </Option>
          {tracks.subs.map((track) => (
            <Option
              key={track.id}
              selected={tracks.activeSub === track.id}
              onClick={() => tracks.selectSub(track.id)}
            >
              {track.label}
              {track.tag && <span className="zp-flag">{track.tag}</span>}
            </Option>
          ))}
          {!tracks.subs.length && !player.live && (
            <p className="zp-empty">Este vídeo não tem legendas.</p>
          )}
          {props.online && (
            <Option chevron onClick={() => player.setMenu("online")}>
              Procurar online…
            </Option>
          )}
          <Option chevron onClick={() => player.setMenu("subStyle")}>
            Estilo das legendas
          </Option>
          {tracks.activeSub >= 0 && (
            <>
              <div className="zp-sep" />
              <Stepper
                label="Atraso"
                value={formatDelay(tracks.subDelay)}
                onMinus={() => tracks.setSubDelay(tracks.subDelay - 0.1)}
                onPlus={() => tracks.setSubDelay(tracks.subDelay + 0.1)}
                onReset={() => tracks.setSubDelay(0)}
              />
            </>
          )}
        </>
      )}
      {menu === "audio" && (
        <>
          {tracks.audio.map((track) => (
            <Option
              key={track.id}
              selected={tracks.activeAudio === track.id}
              onClick={() => tracks.selectAudio(track.id)}
            >
              {track.label}
            </Option>
          ))}
          {tracks.audio.length < 2 && (
            <p className="zp-empty">Este vídeo tem uma só faixa de áudio.</p>
          )}
          <div className="zp-sep" />
          <Option
            selected={player.night}
            hint="Suaviza picos de som"
            onClick={player.toggleNight}
          >
            Modo noite
          </Option>
        </>
      )}
      {menu === "more" && (
        <>
          {props.more?.map((item) => (
            <Option
              key={item.label}
              icon={item.icon}
              selected={item.pressed}
              className={item.record ? "zp-opt--rec" : ""}
              onClick={pick(item.onClick)}
            >
              {item.label}
            </Option>
          ))}
          {document.pictureInPictureEnabled && (
            <Option
              icon="pip"
              selected={player.pip}
              onClick={pick(() => void player.togglePip())}
            >
              {player.pip ? "Sair da janela flutuante" : "Janela flutuante"}
            </Option>
          )}
        </>
      )}
      {menu === "subStyle" && <SubtitleStylePanel />}
      {menu === "online" && props.online && (
        <OnlineSubtitlesPanel
          query={props.online}
          controller={props.onlineSubs}
          fps={props.fps}
        />
      )}
      {menu === "info" && <InfoPanel {...props} />}
      {menu === "keys" && <KeysPanel live={player.live} />}
    </section>
  );
}

function OnlineSubtitlesPanel({
  query,
  controller,
  fps,
}: {
  query: OnlineSubtitleQuery;
  controller: OnlineController;
  fps?: number;
}) {
  const member = useMemberState();
  const [language, setLanguage] = useState(
    () => preferredLanguages(member.state.preferences)[0],
  );
  const [state, setState] = useState<{
    loading: boolean;
    list?: Awaited<ReturnType<typeof searchSubtitles>>;
    error?: string;
  }>({ loading: true });
  useEffect(() => {
    const abort = new AbortController();
    setState({ loading: true });
    searchSubtitles(query, [language], abort.signal)
      .then((list) => setState({ loading: false, list }))
      .catch((e: Error) => {
        if (!abort.signal.aborted)
          setState({ loading: false, error: e.message });
      });
    return () => abort.abort();
    // The query is rebuilt on every render; its content is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(query), language]);
  const ranked = rankSubtitles(state.list ?? [], fps).slice(0, 30);
  return (
    <div className="zp-online">
      <p className="zp-hint">
        OpenSubtitles · {query.query}
        {query.year ? ` (${query.year})` : ""}
        {query.season !== undefined
          ? ` · T${query.season} E${query.episode}`
          : ""}
      </p>
      <div className="zp-langs" role="radiogroup" aria-label="Língua">
        {ONLINE_LANGUAGES.map(([code, name]) => (
          <button
            key={code}
            role="radio"
            aria-checked={language === code}
            onClick={() => setLanguage(code)}
          >
            {name}
          </button>
        ))}
      </div>
      {state.loading ? (
        <p className="zp-empty">A procurar…</p>
      ) : state.error ? (
        <p className="zp-empty" role="alert">
          {state.error}
        </p>
      ) : !ranked.length ? (
        <p className="zp-empty">Sem legendas nesta língua.</p>
      ) : (
        <ul className="zp-results">
          {ranked.map((s, i) => (
            <li key={s.fileId} className={i === 0 ? "is-best" : ""}>
              <span className="zp-lang">{s.language.toUpperCase()}</span>
              <span>
                <strong>{s.release || onlineLabel(s.language)}</strong>
                <small>
                  {[
                    s.fps ? `${String(s.fps).replace(".", ",")} fps` : "",
                    `${s.downloads.toLocaleString("pt-PT")} downloads`,
                    s.hearingImpaired ? "SDH" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {i === 0 && (
                  <em className="zp-tag zp-tag--best">
                    Melhor correspondência
                  </em>
                )}
                {fitsVideo(s, fps) && (
                  <em className="zp-tag zp-tag--fit">Ajusta a este vídeo</em>
                )}
              </span>
              <button
                aria-label={`Usar ${s.release || onlineLabel(s.language)}`}
                disabled={controller.busy !== undefined}
                onClick={() => void controller.choose(s)}
              >
                {controller.busy === s.fileId ? "…" : "Usar"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {controller.error && (
        <p className="zp-empty" role="alert">
          {controller.error}
        </p>
      )}
      {controller.remaining !== undefined && (
        <p className="zp-hint">Restam {controller.remaining} downloads hoje.</p>
      )}
    </div>
  );
}

export function useSubtitleStyle() {
  const member = useMemberState();
  const style = subtitleStyle(member.state.preferences);
  const save = (next: SubtitleStyle) =>
    void member.save({
      preferences: { ...member.state.preferences, subtitleStyle: next },
    });
  return { style, save };
}

export function SubtitlePresets({
  style,
  onChange,
}: {
  style: SubtitleStyle;
  onChange: (style: SubtitleStyle) => void;
}) {
  const current = matchingPreset(style);
  return (
    <div className="zp-presets" role="radiogroup" aria-label="Predefinições">
      {(Object.keys(SUBTITLE_PRESETS) as SubtitlePreset[]).map((name) => (
        <button
          key={name}
          role="radio"
          aria-checked={current === name}
          onClick={() => onChange(SUBTITLE_PRESETS[name])}
        >
          <b style={subtitleVariables(SUBTITLE_PRESETS[name])}>Aa</b>
          {PRESET_NAMES[name]}
        </button>
      ))}
    </div>
  );
}

const STEP_LABELS: Record<
  keyof typeof LIMITS,
  [string, (v: number) => string]
> = {
  size: ["Tamanho", (v) => `${v}%`],
  outline: ["Contorno", (v) => (v ? `${v} px` : "Sem")],
  shadow: ["Sombra", (v) => ["Sem", "Leve", "Média", "Forte"][v]],
  background: ["Fundo", (v) => `${v}%`],
  elevation: ["Elevação", (v) => `${v}%`],
};

function SubtitleStylePanel() {
  const { style, save } = useSubtitleStyle();
  const set = (patch: Partial<SubtitleStyle>) => save({ ...style, ...patch });
  return (
    <div className="zp-substyle">
      <SubtitlePresets style={style} onChange={save} />
      {(Object.keys(LIMITS) as (keyof typeof LIMITS)[]).map((key) => {
        const [min, max, step] = LIMITS[key];
        const [label, show] = STEP_LABELS[key];
        return (
          <div className="zp-step" key={key}>
            <span>{label}</span>
            <button
              aria-label={`${label} menos`}
              disabled={style[key] <= min}
              onClick={() => set({ [key]: Math.max(min, style[key] - step) })}
            >
              −
            </button>
            <output>{show(style[key])}</output>
            <button
              aria-label={`${label} mais`}
              disabled={style[key] >= max}
              onClick={() => set({ [key]: Math.min(max, style[key] + step) })}
            >
              +
            </button>
          </div>
        );
      })}
      <div className="zp-swatches" role="radiogroup" aria-label="Cor">
        {SUBTITLE_COLORS.map((color) => (
          <button
            key={color}
            role="radio"
            aria-checked={style.color === color}
            aria-label={`Cor ${color}`}
            style={{ background: color }}
            onClick={() => set({ color })}
          />
        ))}
      </div>
      <div className="zp-fonts">
        {(
          [
            ["sans", "Sans"],
            ["serif", "Serif"],
            ["mono", "Mono"],
          ] as const
        ).map(([font, label]) => (
          <button
            key={font}
            aria-pressed={style.font === font}
            onClick={() => set({ font })}
          >
            {label}
          </button>
        ))}
        <button
          aria-pressed={style.bold}
          aria-label="Negrito"
          onClick={() => set({ bold: !style.bold })}
        >
          <b>B</b>
        </button>
        <button
          aria-pressed={style.italic}
          aria-label="Itálico"
          onClick={() => set({ italic: !style.italic })}
        >
          <i>I</i>
        </button>
      </div>
    </div>
  );
}

function Stepper({
  label,
  value,
  onMinus,
  onPlus,
  onReset,
}: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
  onReset: () => void;
}) {
  return (
    <div className="zp-step">
      <span>{label}</span>
      <button aria-label={`${label} menos 0,1 s`} onClick={onMinus}>
        −
      </button>
      <output>{value}</output>
      <button aria-label={`${label} mais 0,1 s`} onClick={onPlus}>
        +
      </button>
      <button aria-label={`Repor ${label.toLowerCase()}`} onClick={onReset}>
        ↺
      </button>
    </div>
  );
}

function InfoPanel({ video: videoRef, info = [] }: ChromeProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const video = videoRef.current;
  const quality = video?.getVideoPlaybackQuality?.();
  let ahead = 0;
  if (video)
    for (let i = 0; i < video.buffered.length; i++)
      if (
        video.buffered.start(i) <= video.currentTime &&
        video.buffered.end(i) >= video.currentTime
      )
        ahead = video.buffered.end(i) - video.currentTime;
  const width = video?.videoWidth ?? 0,
    height = video?.videoHeight ?? 0;
  const rows: [string, string][] = [
    ["Vídeo", width ? `${width}×${height}` : "—"],
    ["Qualidade", qualityLabel(height) || "—"],
    [
      "Fotogramas perdidos",
      quality
        ? `${quality.droppedVideoFrames} / ${quality.totalVideoFrames}`
        : "—",
    ],
    ["Em buffer", `${Math.round(ahead)} s`],
    ...(typeof info === "function" ? info() : info),
  ];
  return (
    <dl className="zp-info">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function KeysPanel({ live }: { live: boolean }) {
  const keys: [string, string][] = [
    ["Reproduzir/Pausa", "Espaço · K"],
    ...(live
      ? ([
          ["Mudar de canal", "↑ ↓ · 0–9"],
          ["Lista de canais", "Enter"],
        ] as [string, string][])
      : ([
          ["Recuar/Avançar", "← → · J L"],
          ["Volume", "↑ ↓ · roda"],
          ["Velocidade", "< · >"],
          ["Próximo episódio", "N"],
        ] as [string, string][])),
    ["Legendas on/off", "C"],
    ["Atraso das legendas", "Z · X"],
    ["Aspecto", "A"],
    ["Som", "M"],
    ["Ecrã inteiro", "F · duplo clique"],
    ["Informação técnica", "I"],
    ["Fechar / voltar", "Esc"],
  ];
  return (
    <dl className="zp-keys">
      {keys.map(([label, key]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <kbd>{key}</kbd>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function PlayerLoading({ label }: { label: string }) {
  return (
    <div className="zp-center" role="status">
      <div className="zp-loading">
        <span className="zp-spin" aria-hidden="true" />
        <p>{label}</p>
      </div>
    </div>
  );
}

export function PlayerError({
  title = "Não foi possível reproduzir",
  message,
  onRetry,
  children,
  className = "",
}: {
  title?: string;
  className?: string;
  message: string;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="zp-center">
      <div className={`zp-error zp-ui ${className}`} role="alert">
        <span className="zp-error__icon">
          <Icon name="warning" />
        </span>
        <h2>{title}</h2>
        <p>{message}</p>
        <div className="zp-error__actions">
          {onRetry && (
            <button
              className="zp-pill zp-pill--primary"
              onClick={onRetry}
              autoFocus
            >
              Tentar de novo
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

export function UpNext({
  thumbnail,
  label,
  title,
  remaining,
  total,
  onPlay,
  onCancel,
  onResume,
  playHref,
  children,
}: {
  thumbnail?: string;
  label: string;
  title: string;
  remaining?: number | null;
  total: number;
  onPlay?: () => void;
  onCancel?: () => void;
  /** Offered after a cancel, so autoplay can be switched back on. */
  onResume?: () => void;
  playHref?: string;
  children?: ReactNode;
}) {
  return (
    <aside className="zp-upnext zp-ui" aria-label="Próximo episódio">
      <div className="zp-upnext__thumb">
        {thumbnail && <img src={thumbnail} alt="" />}
        {remaining != null && (
          <i style={{ transform: `scaleX(${1 - remaining / total})` }} />
        )}
      </div>
      <div className="zp-upnext__meta">
        {remaining != null ? (
          <small role="status">Próximo episódio em {remaining} s</small>
        ) : (
          <small>A seguir</small>
        )}
        <strong>
          {label} · {title}
        </strong>
        <div className="zp-upnext__btns">
          {playHref ? (
            <a className="zp-pill zp-pill--primary" href={playHref}>
              Ver agora
            </a>
          ) : (
            <button className="zp-pill zp-pill--primary" onClick={onPlay}>
              Ver agora
            </button>
          )}
          {onCancel && remaining != null && (
            <button className="zp-pill" onClick={onCancel}>
              Cancelar
            </button>
          )}
          {onResume && remaining == null && (
            <button className="zp-pill" onClick={onResume}>
              Retomar reprodução automática
            </button>
          )}
        </div>
        {children}
      </div>
    </aside>
  );
}
