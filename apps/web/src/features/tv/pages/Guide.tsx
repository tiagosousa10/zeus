import { clock as time } from "../../../shared/models/settings";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type CSSProperties,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { tvAPI } from "../services/data";
import { useTV } from "../hooks/state";
import { EmptyState, Skeleton } from "../components/ui";
import { toggleFavorite } from "../models/helpers";
import { isVirtualFolder } from "../models/folders";
import { catchupTarget, inArchive } from "../components/CatchupDialog";
import {
  RECORD_AFTER,
  RECORD_BEFORE,
  useRecordings,
} from "../hooks/useRecordings";
import type { Programme } from "../models/types";
import { ZAP_DELAY } from "../models/playback-helpers";
import { GUIDE_KEYS, KeysHelp, useKeysHelp } from "../components/TVKeys";
import {
  civilDate,
  localDayKey as dayKey,
  shiftLocalDay,
  localDayBounds,
  guideBlock,
  guideWindows,
  mergeGuideWindows,
  type GuideGrid as Grid,
} from "../models/guide-helpers";
export default function Guide() {
  const recordings = useRecordings();
  const tv = useTV(),
    [day, setDay] = useState(dayKey(Date.now())),
    // Favourites and Recent are not guide folders; "Só favoritos" covers the first.
    [category, setCategory] = useState(
      isVirtualFolder(tv.categoryId) ? "" : (tv.categoryId ?? ""),
    ),
    [favorites, setFavorites] = useState(false),
    [page, setPage] = useState(0),
    [clock, setClock] = useState(Date.now()),
    [selected, setSelected] = useState<{
      channel: Grid["channels"][number];
      /** Absent when the channel itself was chosen and nothing is on air. */
      programme?: Programme;
    } | null>(null),
    scroll = useRef<HTMLDivElement>(null);
  const { from, to } = localDayBounds(day);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hours = (to - from) / 3600000;
  const [nowRequest, setNowRequest] = useState(0);
  const q = useQuery({
    queryKey: [
      "tv",
      tv.listId,
      "guide",
      tv.visibility,
      day,
      timezone,
      category,
      favorites,
      page,
      tv.prefs.favorites.live.join(","),
    ],
    queryFn: async ({ signal }) =>
      mergeGuideWindows(
        await Promise.all(
          guideWindows(from, to).map((window) =>
            tvAPI.guideWindow(
              tv.listId,
              {
                from: window.from,
                to: window.to,
                timezone,
                page,
                category,
                favorites,
              },
              signal,
            ),
          ),
        ),
      ),
  });
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const goNow = () => {
    setDay(dayKey(Date.now()));
    setClock(Date.now());
    setNowRequest((n) => n + 1);
  };
  // Runs after an uncached grid replaces its skeleton, and after Agora changes the date.
  useEffect(() => {
    if (!q.data || day !== dayKey(Date.now())) return;
    scroll.current?.scrollTo({
      left: Math.max(
        0,
        ((Date.now() - from) / (to - from)) * hours * 240 - 200,
      ),
      behavior: "instant",
    });
  }, [day, from, to, hours, q.data, nowRequest]);
  const navigationAnchor = useRef<{
    element: HTMLButtonElement;
    time: number;
  } | null>(null);
  const moveProgramme = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
    )
      return;
    event.preventDefault();
    const current = event.currentTarget;
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const time =
      navigationAnchor.current?.element === current
        ? navigationAnchor.current.time
        : Number(current.dataset.start);
    const rows = Array.from(
      scroll.current?.querySelectorAll<HTMLElement>(".tv-guide-row") ?? [],
    );
    const row = current.closest<HTMLElement>(".tv-guide-row")!;
    const visible = (r: HTMLElement) =>
      Array.from(
        r.querySelectorAll<HTMLButtonElement>("button[data-start]"),
      ).filter((b) => b.offsetParent !== null);
    const buttons = visible(row);
    let next: HTMLButtonElement | undefined;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight")
      next =
        buttons[
          buttons.indexOf(current) + (event.key === "ArrowRight" ? 1 : -1)
        ];
    else {
      const direction = event.key === "ArrowDown" ? 1 : -1;
      for (
        let index = rows.indexOf(row) + direction;
        index >= 0 && index < rows.length;
        index += direction
      ) {
        const candidates = visible(rows[index]);
        const distance = (b: HTMLButtonElement) =>
          time < Number(b.dataset.start)
            ? Number(b.dataset.start) - time
            : time >= Number(b.dataset.stop)
              ? time - Number(b.dataset.stop) + 1
              : 0;
        next = candidates.sort((a, b) => distance(a) - distance(b))[0];
        if (next) break;
      }
    }
    if (next)
      navigationAnchor.current = {
        element: next,
        time: horizontal ? Number(next.dataset.start) : time,
      };
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  };
  const today = dayKey(clock);
  const yesterday = shiftLocalDay(today, -1);
  const tomorrow = shiftLocalDay(today, 1);
  // Three days back serve catch-up; six ahead cover what providers publish.
  const dates = Array.from({ length: 10 }, (_, i) =>
    shiftLocalDay(today, i - 3),
  );
  const target = (c: Grid["channels"][number]) => ({
    section: "live" as const,
    id: c.id,
    title: c.name,
    categoryId: c.categoryId,
  });
  const onAir = (p: Programme) => p.start <= clock && p.stop > clock;
  // First click selects a programme; a second one on the same on-air programme plays it.
  const choose = (c: Grid["channels"][number], p: Programme) => {
    const same =
      selected?.channel.id === c.id && selected.programme?.start === p.start;
    if (same && onAir(p)) tv.play(target(c));
    else setSelected({ channel: c, programme: p });
  };
  // A channel works as in the Workspace: the first click previews, the second plays.
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(previewTimer.current), []);
  useEffect(() => {
    if (tv.target && !tv.target.inline) clearTimeout(previewTimer.current);
  }, [tv.target]);
  const chooseChannel = (c: Grid["channels"][number]) => {
    clearTimeout(previewTimer.current);
    if (selected?.channel.id === c.id) return tv.play(target(c));
    setSelected({ channel: c, programme: c.programmes.find(onAir) });
    previewTimer.current = setTimeout(() => tv.preview(target(c)), ZAP_DELAY);
  };
  const help = useKeysHelp(!(tv.target && !tv.target.inline));
  const scrollBy = (hoursDelta: number) =>
    scroll.current?.scrollBy({ left: hoursDelta * 240, behavior: "smooth" });
  return (
    <section className="tv-guide">
      <h1>Guia</h1>
      <div className="tv-guide-filters">
        <div className="tv-toolbar">
          {dates.map((d) => (
            <button
              key={d}
              aria-pressed={day === d}
              onClick={() => {
                setDay(d);
                setPage(0);
              }}
            >
              {d === today
                ? "Hoje"
                : d === yesterday
                  ? "Ontem"
                  : d === tomorrow
                    ? "Amanhã"
                    : shortDay(d)}
            </button>
          ))}
        </div>
        <div className="tv-toolbar">
          <select
            aria-label="Pasta"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Todas as pastas</option>
            {tv.summary?.sections.live?.categories
              .filter((c) => !c.hidden)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <button
            aria-pressed={favorites}
            onClick={() => {
              setFavorites((v) => !v);
              setPage(0);
            }}
          >
            ★ Só favoritos
          </button>
        </div>
      </div>
      {selected && (
        <GuideInfo
          channel={selected.channel}
          programme={selected.programme}
          onAir={!!selected.programme && onAir(selected.programme)}
          onClose={() => setSelected(null)}
        />
      )}
      {q.isPending ? (
        <Skeleton />
      ) : q.error ? (
        <EmptyState
          title="Não foi possível carregar o guia"
          action={
            <div className="tv-toolbar tv-empty-actions">
              <button onClick={() => void q.refetch()}>Tentar de novo</button>
              <button onClick={() => tv.navigate({ section: "live" })}>
                Ver canais sem guia
              </button>
            </div>
          }
        >
          {q.error.message}
        </EmptyState>
      ) : !q.data?.channels.length ? (
        <EmptyState title="Sem programação disponível">
          O fornecedor não disponibilizou programação para esta selecção.
        </EmptyState>
      ) : (
        <>
          <div className="tv-guide-nav">
            <p className="tv-guide-date">
              Programação de {new Date(from).toLocaleDateString("pt-PT")} · Hora
              local
            </p>
            <div className="tv-toolbar">
              <button aria-label="Recuar uma hora" onClick={() => scrollBy(-1)}>
                ‹ 1 h
              </button>
              <button onClick={goNow}>Agora</button>
              <button aria-label="Avançar uma hora" onClick={() => scrollBy(1)}>
                1 h ›
              </button>
            </div>
          </div>
          <div
            className="tv-guide-scroll"
            ref={scroll}
            onKeyDown={(e) => {
              if (e.key !== "PageUp" && e.key !== "PageDown") return;
              e.preventDefault();
              const width = scroll.current?.clientWidth ?? 0;
              scroll.current?.scrollBy({
                left:
                  (e.key === "PageDown" ? 1 : -1) * Math.max(240, width - 200),
                behavior: "smooth",
              });
            }}
          >
            <div
              className="tv-guide-grid"
              style={
                {
                  "--guide-width": `${200 + hours * 240}px`,
                } as CSSProperties
              }
            >
              <div
                className="tv-guide-hours"
                style={{ gridTemplateColumns: `200px repeat(${hours}, 240px)` }}
              >
                <span />
                {Array.from({ length: hours }, (_, i) => (
                  <span key={i}>{time(from + i * 3600000)}</span>
                ))}
              </div>
              {q.data.channels.map((c) => (
                <div className="tv-guide-row" key={c.id}>
                  <button
                    className="tv-guide-channel"
                    aria-current={
                      selected?.channel.id === c.id ? "true" : undefined
                    }
                    onClick={() => chooseChannel(c)}
                  >
                    {c.logo && <img src={c.logo} alt="" />}
                    <strong>{c.name}</strong>
                    {c.archiveDays ? (
                      <small
                        className="tv-guide-archive"
                        title={`Ver de novo até ${c.archiveDays} dias`}
                      >
                        ↺ {c.archiveDays}d
                      </small>
                    ) : null}
                  </button>
                  <div
                    className="tv-guide-timeline"
                    style={{ width: hours * 240 }}
                  >
                    {gaps(c.programmes, from, to).map((gap) => (
                      <span
                        key={`gap:${gap.start}`}
                        className="tv-guide-gap"
                        style={{
                          left: `${((gap.start - from) / (to - from)) * 100}%`,
                          width: `${((gap.stop - gap.start) / (to - from)) * 100}%`,
                        }}
                      >
                        Sem informação
                      </span>
                    ))}
                    {c.programmes
                      .filter((p) => p.stop > from && p.start < to)
                      .map((p, i) => (
                        <button
                          key={`${p.start}:${i}`}
                          data-start={p.start}
                          data-stop={p.stop}
                          onKeyDown={moveProgramme}
                          aria-pressed={
                            selected?.channel.id === c.id &&
                            selected.programme?.start === p.start
                          }
                          className={
                            (p.start <= clock && p.stop > clock
                              ? "is-now"
                              : "") + (p.stop <= clock ? " is-past" : "")
                          }
                          style={(({ left, width }) => ({
                            left: `${left}%`,
                            width: `${width}%`,
                          }))(guideBlock(p, from, to))}
                          onClick={() => choose(c, p)}
                        >
                          <small>
                            {time(p.start)} – {time(p.stop)}
                          </small>
                          <strong>{p.title}</strong>
                          {inArchive(c, p, clock) && p.stop <= clock && (
                            <span
                              className="tv-guide-mark"
                              aria-label="Disponível para rever"
                            >
                              ↺
                            </span>
                          )}
                          {recordings.forProgramme(tv.listId, c.id, p) && (
                            <span
                              className="tv-guide-mark tv-guide-mark--rec"
                              aria-label="Gravação agendada"
                            >
                              ●
                            </span>
                          )}
                          {p.start <= clock && p.stop > clock && (
                            <progress
                              value={clock - p.start}
                              max={p.stop - p.start}
                            />
                          )}
                        </button>
                      ))}
                    {clock >= from && clock < to && (
                      <span
                        className="tv-now-line"
                        style={{
                          left: `${((clock - from) / (to - from)) * 100}%`,
                        }}
                      />
                    )}
                  </div>
                  <div className="tv-guide-mobile">
                    {(day === dayKey(clock)
                      ? c.programmes.filter((p) => p.stop > clock)
                      : c.programmes
                    )
                      .slice(0, 2)
                      .map((p) => (
                        <button
                          key={p.start}
                          data-start={p.start}
                          data-stop={p.stop}
                          onKeyDown={moveProgramme}
                          onClick={() => choose(c, p)}
                        >
                          <small>
                            {time(p.start)} – {time(p.stop)}
                          </small>
                          <strong>{p.title}</strong>
                        </button>
                      ))}
                    {!c.programmes.length && <span>Sem programação</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="tv-toolbar">
            <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
              Anterior
            </button>
            <span>
              {page + 1} / {Math.max(1, Math.ceil(q.data.total / 40))}
            </span>
            <button
              disabled={(page + 1) * 40 >= q.data.total}
              onClick={() => setPage((p) => p + 1)}
            >
              Seguinte
            </button>
          </div>
        </>
      )}
      {help.open && <KeysHelp keys={GUIDE_KEYS} onClose={help.close} />}
    </section>
  );
}

/** Periods of the visible day with no programme, at least 30 minutes long. */
function gaps(programmes: Programme[], from: number, to: number) {
  const out: { start: number; stop: number }[] = [];
  let cursor = from;
  for (const p of [...programmes].sort((a, b) => a.start - b.start)) {
    if (p.start - cursor >= 1800000) out.push({ start: cursor, stop: p.start });
    cursor = Math.max(cursor, p.stop);
  }
  if (to - cursor >= 1800000) out.push({ start: cursor, stop: to });
  return out;
}

function GuideInfo({
  channel,
  programme,
  onAir,
  onClose,
}: {
  channel: Grid["channels"][number];
  programme?: Programme;
  onAir: boolean;
  onClose: () => void;
}) {
  const tv = useTV();
  const target = {
    section: "live" as const,
    id: channel.id,
    title: channel.name,
    categoryId: channel.categoryId,
  };
  const previewing = tv.target?.id === channel.id && tv.target.inline;
  const favorite = tv.prefs.favorites.live.includes(channel.id);
  const recordings = useRecordings();
  const scheduled =
    programme && recordings.forProgramme(tv.listId, channel.id, programme);
  const future = !!programme && programme.start > Date.now();
  const archived = !!programme && inArchive(channel, programme);
  const live = onAir || !programme;
  const left = programme
    ? Math.max(0, Math.round((programme.stop - Date.now()) / 60000))
    : 0;
  return (
    <section className="tv-guide-info" aria-label="Programa seleccionado">
      <div className="tv-preview-screen">
        <div className="tv-preview-slot" ref={tv.setPreviewSlot} />
        {!previewing && (
          <div className="tv-preview-start" aria-hidden="true">
            {channel.logo ? <img src={channel.logo} alt="" /> : channel.name}
          </div>
        )}
      </div>
      <div className="tv-guide-info-copy">
        <p className="tv-guide-info-meta">
          {onAir && <span className="tv-preview-now">Agora</span>}{" "}
          {channel.name}
          {programme && ` · ${time(programme.start)}–${time(programme.stop)}`}
          {onAir && ` · ${left} min restantes`}
        </p>
        <h2>{programme?.title ?? channel.name}</h2>
        <p>
          {programme
            ? programme.description ||
              "O fornecedor não disponibilizou uma descrição."
            : "Sem programação no guia para agora."}
        </p>
        <div className="tv-toolbar">
          {live && (
            <button
              className="tv-primary"
              onClick={() =>
                previewing ? tv.play(target) : tv.preview(target)
              }
            >
              {previewing ? "▶ Ecrã inteiro" : "▶ Ver agora"}
            </button>
          )}
          {archived && (
            <button
              className={onAir ? undefined : "tv-primary"}
              onClick={() =>
                tv.play(
                  catchupTarget(
                    { ...channel, archiveDays: channel.archiveDays! },
                    programme!,
                  ),
                )
              }
            >
              ↺ Ver desde o início
            </button>
          )}
          {programme &&
            (future || onAir) &&
            (scheduled ? (
              <button
                className="tv-record is-on"
                onClick={() => void recordings.stop(scheduled).catch(() => {})}
              >
                {scheduled.status === "recording"
                  ? "■ Parar gravação"
                  : "Cancelar gravação"}
              </button>
            ) : (
              <button
                className="tv-record"
                onClick={() =>
                  void recordings
                    .record({
                      listId: tv.listId,
                      channelId: channel.id,
                      channelName: channel.name,
                      ...(channel.logo ? { logo: channel.logo } : {}),
                      title: programme.title,
                      start: programme.start - RECORD_BEFORE,
                      end: programme.stop + RECORD_AFTER,
                    })
                    .catch(() => {})
                }
              >
                <i className="tv-record-dot" aria-hidden="true" /> Gravar
              </button>
            ))}
          <button
            aria-pressed={favorite}
            onClick={() =>
              void tv
                .updatePrefs((p) => toggleFavorite(p, "live", channel.id))
                .catch(() => {})
            }
          >
            {favorite ? "★ Favorito" : "☆ Favorito"}
          </button>
          <button onClick={onClose}>Fechar</button>
        </div>
        {recordings.notice && <p role="status">{recordings.notice}</p>}
      </div>
    </section>
  );
}

/** "Sáb 28": compact chips for the ten-day strip. */
function shortDay(day: string) {
  const date = civilDate(day);
  const weekday = date
    .toLocaleDateString("pt-PT", { weekday: "short" })
    .replace(".", "");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${date.getDate()}`;
}
