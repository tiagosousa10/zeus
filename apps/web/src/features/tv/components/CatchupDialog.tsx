import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTV } from "../hooks/state";
import { tvAPI } from "../services/data";
import { Modal } from "./ui";
import type { Programme } from "../models/types";

const DAY = 86_400_000;
const clock = (value: number) =>
  new Date(value).toLocaleTimeString("pt-PT", {
    hour: "2-digit",
    minute: "2-digit",
  });
const length = (p: Programme) => {
  const minutes = Math.round((p.stop - p.start) / 60000);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")}` : ""}`
    : `${minutes} min`;
};
const dayLabel = (offset: number, start: number) => {
  if (offset === 0) return "Hoje";
  if (offset === 1) return "Ontem";
  const weekday = new Date(start)
    .toLocaleDateString("pt-PT", { weekday: "short" })
    .replace(".", "");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${new Date(start).getDate()}`;
};

export interface ArchivedChannel {
  id: string;
  name: string;
  categoryId?: string;
  archiveDays: number;
}

/** Catch-up target for a programme that has already started. */
export function catchupTarget(
  channel: ArchivedChannel,
  p: Programme,
  now = Date.now(),
) {
  // Archives are addressed by the minute; a programme on air ends at "now".
  const start = Math.floor(p.start / 60000) * 60000;
  const end = Math.min(p.stop, now);
  return {
    section: "live" as const,
    id: channel.id,
    title: channel.name,
    categoryId: channel.categoryId,
    catchup: {
      start,
      duration: Math.min(
        MAX_CATCHUP,
        Math.max(60, Math.floor((end - start) / 1000)),
      ),
      title: p.title,
    },
  };
}
/** Longest catch-up the server accepts, in seconds. */
const MAX_CATCHUP = 6 * 3600;
/** Whether a programme can still be watched from its start. */
export const inArchive = (
  channel: { archiveDays?: number },
  p: Programme,
  now = Date.now(),
) =>
  !!channel.archiveDays &&
  p.start < now &&
  p.start >= now - channel.archiveDays * DAY;

export function CatchupDialog({
  channel,
  onClose,
}: {
  channel: ArchivedChannel;
  onClose: () => void;
}) {
  const tv = useTV();
  const [day, setDay] = useState(0);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const from = midnight.getTime() - day * DAY;
  const guide = useQuery({
    queryKey: ["tv", tv.listId, "catchup", channel.id, from],
    queryFn: ({ signal }) =>
      tvAPI.channelGuide(tv.listId, channel.id, from, from + DAY, signal),
  });
  const now = Date.now();
  const programmes = (guide.data ?? [])
    .filter((p) => inArchive(channel, p, now))
    .sort((a, b) => b.start - a.start);
  const days = Array.from(
    { length: Math.min(channel.archiveDays + 1, 8) },
    (_, i) => i,
  );
  return (
    <Modal title={`Ver de novo · ${channel.name}`} onClose={onClose}>
      <p className="tv-catchup-hint">
        Disponível até {channel.archiveDays}{" "}
        {channel.archiveDays === 1 ? "dia" : "dias"} para trás.
      </p>
      <div className="tv-toolbar" role="group" aria-label="Dia">
        {days.map((offset) => (
          <button
            key={offset}
            aria-pressed={day === offset}
            onClick={() => setDay(offset)}
          >
            {dayLabel(offset, midnight.getTime() - offset * DAY)}
          </button>
        ))}
      </div>
      {guide.isPending ? (
        <p role="status">A carregar programação…</p>
      ) : guide.error ? (
        <p role="alert">
          Não foi possível carregar a programação.{" "}
          <button onClick={() => void guide.refetch()}>Tentar de novo</button>
        </p>
      ) : !programmes.length ? (
        <p>Nada para rever neste canal de momento.</p>
      ) : (
        <ol className="tv-catchup-list">
          {programmes.map((p) => (
            <li key={`${p.start}:${p.title}`}>
              <time>{clock(p.start)}</time>
              <div>
                <strong>{p.title}</strong>
                <small>
                  {length(p)}
                  {p.description && ` · ${p.description}`}
                </small>
              </div>
              <button
                onClick={() => {
                  onClose();
                  tv.play(catchupTarget(channel, p));
                }}
              >
                ▶ Ver
              </button>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
