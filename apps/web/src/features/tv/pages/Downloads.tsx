import { useEffect, useRef, useState } from "react";
import { useTV } from "../hooks/state";
import { useDownloads } from "../hooks/useDownloads";
import { tvAPI } from "../services/data";
import { EmptyState, Skeleton } from "../components/ui";
import type { Download } from "../models/types";

const size = (bytes = 0) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} GB`
    : `${Math.round(bytes / 1024 ** 2).toLocaleString("pt-PT")} MB`;

/** Films and episodes kept on this Mac, the queue first. */
export default function Downloads() {
  const tv = useTV();
  const downloads = useDownloads();
  const [confirm, setConfirm] = useState<string>();
  const data = downloads.data;
  // Speed comes from how much grew between two refreshes.
  const last = useRef(new Map<string, { bytes: number; at: number }>());
  const [speeds, setSpeeds] = useState<Record<string, number>>({});
  useEffect(() => {
    const now = Date.now();
    const next: Record<string, number> = {};
    for (const d of data?.items ?? []) {
      const before = last.current.get(d.id);
      if (d.status === "downloading" && before && d.bytes > before.bytes)
        next[d.id] = ((d.bytes - before.bytes) / (now - before.at)) * 1000;
      last.current.set(d.id, { bytes: d.bytes, at: now });
    }
    setSpeeds(next);
  }, [data]);
  if (!data) return <Skeleton />;
  if (!downloads.enabled)
    return (
      <EmptyState title="Os downloads existem na app para Mac">
        Instala a app Zeus no Mac para guardar filmes e episódios no disco.
      </EmptyState>
    );
  const queue = downloads.items.filter((d) => d.status !== "done");
  const done = downloads.items
    .filter((d) => d.status === "done")
    .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  // A download keeps the list it came from; playing it opens that list.
  const play = (d: Download) => {
    const target = {
      section: d.section,
      id: d.itemId,
      episodeId: d.episodeId,
      title: d.subtitle ? `${d.title} · ${d.subtitle}` : d.title,
    };
    if (d.listId === tv.listId) tv.play(target);
    else tv.setListId(d.listId, target);
  };
  const row = (d: Download) => {
    const speed = speeds[d.id];
    const share = d.total ? d.bytes / d.total : 0;
    const status =
      d.status === "downloading"
        ? `A descarregar · ${size(d.bytes)}${d.total ? ` de ${size(d.total)}` : ""}${speed ? ` · ${size(speed)}/s` : ""}`
        : d.status === "queued"
          ? "Na fila"
          : d.status === "paused"
            ? `Em pausa · ${size(d.bytes)}${d.total ? ` de ${size(d.total)}` : ""}`
            : d.status === "failed"
              ? (d.error ?? "Falhou")
              : `${size(d.total ?? d.bytes)} · ${new Date(d.doneAt ?? d.createdAt).toLocaleDateString("pt-PT")}`;
    return (
      <article key={d.id} className={`tv-download is-${d.status}`}>
        {d.hasPoster ? (
          <img src={tvAPI.downloadPoster(d.id)} alt="" />
        ) : (
          <span className="tv-download-art">{d.title.slice(0, 2)}</span>
        )}
        <div>
          <strong>
            {d.title}
            {d.subtitle ? ` · ${d.subtitle}` : ""}
          </strong>
          <small>{status}</small>
          {d.status !== "done" && (
            <progress
              aria-label={`Progresso de ${d.title}`}
              value={share}
              max={1}
            />
          )}
        </div>
        <div className="tv-toolbar">
          {d.status === "done" && (
            <button className="tv-primary" onClick={() => play(d)}>
              ▶ Ver offline
            </button>
          )}
          {(d.status === "downloading" || d.status === "queued") && (
            <button onClick={() => void downloads.pause(d)}>⏸ Pausar</button>
          )}
          {(d.status === "paused" || d.status === "failed") && (
            <button onClick={() => void downloads.resume(d)}>▶ Retomar</button>
          )}
          {confirm === d.id ? (
            <>
              <button
                className="tv-danger"
                onClick={() => {
                  setConfirm(undefined);
                  void downloads.remove(d);
                }}
              >
                Apagar do disco
              </button>
              <button onClick={() => setConfirm(undefined)}>Cancelar</button>
            </>
          ) : (
            <button
              aria-label={`Apagar ${d.title}${d.subtitle ? ` · ${d.subtitle}` : ""}`}
              onClick={() => setConfirm(d.id)}
            >
              Apagar
            </button>
          )}
        </div>
      </article>
    );
  };
  return (
    <section className="tv-downloads">
      <div className="tv-section-heading">
        <h1 className="tv-folder-title">Downloads</h1>
        {queue.some(
          (d) => d.status === "downloading" || d.status === "queued",
        ) && (
          <button onClick={() => void downloads.pauseAll()}>
            ⏸ Pausar tudo
          </button>
        )}
      </div>
      <p className="tv-downloads-disk">
        {size(data.used)} usados · {size(data.free)} livres · {data.folder}
      </p>
      {downloads.error && <p role="alert">{downloads.error}</p>}
      {!downloads.items.length ? (
        <EmptyState title="Ainda não descarregaste nada">
          Usa ⬇ num filme ou episódio para o guardar neste Mac.
        </EmptyState>
      ) : (
        <>
          {queue.length > 0 && (
            <>
              <span className="tv-eyebrow">FILA · {queue.length}</span>
              {queue.map(row)}
            </>
          )}
          {done.length > 0 && (
            <>
              <span className="tv-eyebrow">NO DISPOSITIVO · {done.length}</span>
              {done.map(row)}
            </>
          )}
        </>
      )}
    </section>
  );
}
