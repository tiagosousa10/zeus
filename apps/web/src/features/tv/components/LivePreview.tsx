import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI } from "../services/data";
import { toggleFavorite } from "../models/helpers";
import { catchupTarget, inArchive } from "./CatchupDialog";
import type { TVChannel } from "../models/types";

const DAY = 86_400_000;
const DAYS = [
  { offset: -1, label: "Ontem" },
  { offset: 0, label: "Hoje" },
  { offset: 1, label: "Amanhã" },
];
const clock = (value: number) =>
  new Date(value).toLocaleTimeString("pt-PT", {
    hour: "2-digit",
    minute: "2-digit",
  });
const startOfDay = (offset: number) => {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  return day.getTime() + offset * DAY;
};

/** Third Workspace column: the channel playing in place and its guide. */
export function LivePreview({
  channel,
  onHide,
}: {
  channel: TVChannel;
  onHide: () => void;
}) {
  const tv = useTV();
  const [day, setDay] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const from = startOfDay(day);
  const guide = useQuery({
    queryKey: ["tv", tv.listId, "preview-guide", channel.id, from],
    queryFn: ({ signal }) =>
      tvAPI.channelGuide(tv.listId, channel.id, from, from + DAY, signal),
    refetchInterval: 60000,
  });
  const playing = tv.target?.id === channel.id;
  const target = {
    section: "live" as const,
    id: channel.id,
    title: channel.name,
    categoryId: channel.categoryId,
  };
  const favorite = tv.prefs.favorites.live.includes(channel.id);
  const now = Date.now();
  return (
    <aside
      className="tv-preview"
      aria-label={`Pré-visualização de ${channel.name}`}
    >
      <div className="tv-preview-screen">
        <div className="tv-preview-slot" ref={tv.setPreviewSlot} />
        {!(playing && tv.target?.inline) && (
          <button
            className="tv-preview-start"
            onClick={() => tv.preview(target)}
          >
            {channel.logo ? <img src={channel.logo} alt="" /> : channel.name}
            <span>▶ Pré-visualizar</span>
          </button>
        )}
      </div>
      <div className="tv-preview-title">
        <span className="tv-logo">
          {channel.logo ? (
            <img src={channel.logo} alt="" />
          ) : (
            channel.name.slice(0, 3)
          )}
        </span>
        <div>
          <strong>{channel.name}</strong>
          {channel.number !== undefined && (
            <small>Canal {channel.number}</small>
          )}
        </div>
      </div>
      <div className="tv-preview-actions">
        <button className="tv-primary" onClick={() => tv.play(target)}>
          ▶ Ecrã inteiro
        </button>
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
        <button onClick={onHide}>Esconder canal</button>
      </div>
      <div className="tv-preview-days" role="group" aria-label="Dia">
        {DAYS.map((d) => (
          <button
            key={d.offset}
            aria-pressed={day === d.offset}
            onClick={() => setDay(d.offset)}
          >
            {d.label}
          </button>
        ))}
      </div>
      {guide.isPending ? (
        <p role="status">A carregar guia…</p>
      ) : guide.error ? (
        <p role="alert">
          Guia indisponível.{" "}
          <button onClick={() => void guide.refetch()}>Tentar de novo</button>
        </p>
      ) : !guide.data?.length ? (
        <p>Sem programação para este dia.</p>
      ) : (
        <ol className="tv-preview-guide">
          {guide.data.map((p) => {
            const live = p.start <= now && p.stop > now;
            const past = p.stop <= now;
            return (
              <li
                key={`${p.start}:${p.title}`}
                className={live ? "is-now" : past ? "is-past" : undefined}
              >
                <time>{clock(p.start)}</time>
                <div>
                  <strong>
                    {p.title}{" "}
                    {live && <span className="tv-preview-now">Agora</span>}
                  </strong>
                  {live && (
                    <>
                      <span className="tv-preview-bar">
                        <i
                          style={{
                            width: `${((now - p.start) / (p.stop - p.start)) * 100}%`,
                          }}
                        />
                      </span>
                      <small>
                        {Math.max(0, Math.round((p.stop - now) / 60000))} min
                        restantes
                      </small>
                    </>
                  )}
                  {inArchive(channel, p, now) && (
                    <button
                      className="tv-preview-rewind"
                      onClick={() =>
                        tv.play(
                          catchupTarget(
                            { ...channel, archiveDays: channel.archiveDays! },
                            p,
                          ),
                        )
                      }
                    >
                      ↺ Ver desde o início
                    </button>
                  )}
                  {p.description && (
                    <p
                      className={open === p.start ? "is-open" : undefined}
                      onClick={() => setOpen(open === p.start ? null : p.start)}
                    >
                      {p.description}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
