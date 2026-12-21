import { clock } from "../../../shared/models/settings";
import { ZeusLoader } from "../../../shared/components/ZeusLoader";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { TVChannel, Programme } from "../models/types";
import { airedRatio } from "../models/live-list";
import { channelInitials } from "../../../shared/player/models";
const modalStack: HTMLElement[] = [];
let restoreDocumentOverflow = () => {};
export function lockDocumentScroll() {
  // html remains the viewport scroller when global styles set overflow-x: clip.
  // Preserve each axis (including inline priorities) rather than a lossy shorthand.
  const snapshots = [document.documentElement, document.body].map(
    (element) => ({
      element,
      axes: ["overflow-x", "overflow-y"].map((property) => ({
        property,
        value: element.style.getPropertyValue(property),
        priority: element.style.getPropertyPriority(property),
      })),
    }),
  );
  for (const { element } of snapshots) element.style.overflow = "hidden";
  return () => {
    for (const { element, axes } of snapshots) {
      for (const { property, value, priority } of axes) {
        if (value) element.style.setProperty(property, value, priority);
        else element.style.removeProperty(property);
      }
    }
  };
}
let originalFocus: HTMLElement | null = null;
export const hasOpenModal = () => modalStack.length > 0;
export function ownsModalInteraction(element: HTMLElement | null) {
  return !!element && !!modalStack.at(-1)?.contains(element);
}
export function Modal({
  title,
  children,
  onClose,
  className = "",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const root = useRef<HTMLDivElement>(null),
    id = useId();
  useEffect(() => {
    const previous = previousFocus.current;
    const element = root.current!;
    if (!modalStack.length) {
      restoreDocumentOverflow = lockDocumentScroll();
      originalFocus = previous;
    }
    modalStack.push(element);
    (
      root.current?.querySelector<HTMLElement>("input,select") ||
      root.current?.querySelector<HTMLElement>("button")
    )?.focus();
    const handler = (e: KeyboardEvent) => {
      if (modalStack.at(-1) !== element) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === "Tab") {
        const items = Array.from(
          root.current?.querySelectorAll<HTMLElement>(
            'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]',
          ) || [],
        ).filter(
          (el) =>
            el.offsetParent !== null &&
            !el.closest("[inert]") &&
            getComputedStyle(el).visibility !== "hidden",
        );
        const first = items[0],
          last = items.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      const wasTop = modalStack.at(-1) === element;
      modalStack.splice(modalStack.indexOf(element), 1);
      if (!modalStack.length) restoreDocumentOverflow();
      document.removeEventListener("keydown", handler);
      if (wasTop && previous?.isConnected) previous.focus();
      else if (!modalStack.length && originalFocus?.isConnected)
        originalFocus.focus();
    };
  }, []);
  return createPortal(
    <div
      className="tv-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={root}
        className={"tv-sheet " + className}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
      >
        <header>
          <h2 id={id}>{title}</h2>
          <button onClick={onClose} aria-label="Fechar">
            ✕
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}
export function Outline({ children }: { children: ReactNode }) {
  return (
    <span className="tv-outline" aria-hidden="true">
      {children}
    </span>
  );
}
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="tv-empty">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function Poster({
  src,
  title,
  progress = 0,
  tag,
  onClick,
}: {
  src?: string;
  title: string;
  progress?: number;
  /** Language of this copy, such as PT or EN. */
  tag?: string;
  onClick?: () => void;
}) {
  return (
    <button className="tv-poster" onClick={onClick}>
      {src ? (
        <img src={src} alt="" loading="lazy" />
      ) : (
        <span>{title.slice(0, 2)}</span>
      )}
      {tag && <em className="tv-poster-tag">{tag}</em>}
      <strong>{title}</strong>
      {progress > 0 && <progress aria-hidden="true" value={progress} max={1} />}
    </button>
  );
}
export function ChannelCard({
  channel,
  now,
  next,
  favorite,
  onPlay,
  onFavorite,
  onHide,
  onOpen,
  selected = false,
  number,
}: {
  channel: TVChannel;
  now?: Programme;
  next?: Programme;
  favorite: boolean;
  onPlay: () => void;
  onFavorite: () => void;
  onHide?: () => void;
  /** Double click: straight to the full player. */
  onOpen?: () => void;
  selected?: boolean;
  number?: number;
}) {
  return (
    <article
      className={
        "tv-channel tv-channel--row" + (selected ? " is-selected" : "")
      }
    >
      <button
        className="tv-channel-main"
        aria-current={selected ? "true" : undefined}
        onClick={onPlay}
        onDoubleClick={onOpen}
      >
        {number !== undefined && (
          <span className="tv-channel-number">{number}</span>
        )}
        <ChannelLogo channel={channel} />
        <span className="tv-channel-text">
          <strong>{channel.name}</strong>
          <span className="tv-channel-programme" title={now?.title}>
            {now?.title || "Sem guia"}
          </span>
          {now && (
            <span className="tv-channel-progress" aria-hidden="true">
              <i style={{ width: `${airedRatio(now, Date.now()) * 100}%` }} />
            </span>
          )}
          {next && (
            <small className="tv-channel-next" title={next.title}>
              {clock(next.start)} · A seguir: {next.title}
            </small>
          )}
        </span>
        <span className="tv-channel-hint" aria-hidden="true">
          <kbd>↵</kbd> Ecrã inteiro
        </span>
      </button>
      <button
        className="tv-favorite"
        aria-label={`${favorite ? "Remover" : "Adicionar"} ${channel.name} ${favorite ? "dos" : "aos"} favoritos`}
        aria-pressed={favorite}
        onClick={onFavorite}
      >
        {favorite ? "★" : "☆"}
      </button>
      {onHide && (
        <button
          className="tv-hide"
          aria-label={`Esconder ${channel.name}`}
          title="Esconder canal"
          onClick={onHide}
        >
          ⊘
        </button>
      )}
    </article>
  );
}
/** The channel's logo, or its initials when it has none or it fails to load. */
export function ChannelLogo({ channel }: { channel: TVChannel }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="tv-logo">
      {channel.logo && !broken ? (
        <img
          src={channel.logo}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        channelInitials(channel.name, channel.number)
      )}
    </span>
  );
}
export function Skeleton() {
  return <ZeusLoader />;
}
