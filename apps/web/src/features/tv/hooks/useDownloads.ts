import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { tvAPI } from "../services/data";
import type { Download } from "../models/types";

export const DOWNLOADS_KEY = ["downloads"];

/** Films and episodes kept on this Mac; empty and disabled on the web. */
export function useDownloads() {
  const client = useQueryClient();
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: DOWNLOADS_KEY,
    queryFn: ({ signal }) => tvAPI.downloads(signal),
    staleTime: 30_000,
    retry: false,
    // Progress moves while something downloads.
    refetchInterval: (q) =>
      q.state.data?.items.some(
        (d) => d.status === "downloading" || d.status === "queued",
      )
        ? 1000
        : false,
  });
  const items = query.data?.items ?? [];
  const run = (action: () => Promise<unknown>) =>
    action()
      .then(() => {
        setError("");
        return client.invalidateQueries({ queryKey: DOWNLOADS_KEY });
      })
      .catch((e: Error) => setError(e.message));
  const find = (
    listId: string,
    section: "movie" | "series",
    id: string,
    episodeId?: string,
  ) =>
    items.find(
      (d) =>
        d.listId === listId &&
        d.section === section &&
        d.itemId === id &&
        d.episodeId === episodeId,
    );
  return {
    enabled: query.data?.enabled === true,
    data: query.data,
    items,
    error,
    find,
    add: (input: Parameters<typeof tvAPI.download>[0]) =>
      run(() => tvAPI.download(input)),
    pause: (d: Download) => run(() => tvAPI.pauseDownload(d.id)),
    resume: (d: Download) => run(() => tvAPI.resumeDownload(d.id)),
    remove: (d: Download) => run(() => tvAPI.removeDownload(d.id)),
    pauseAll: () => run(() => tvAPI.pauseAllDownloads()),
  };
}

export const downloadState = (d?: Download) =>
  !d
    ? ""
    : d.status === "done"
      ? "✓ Offline"
      : d.status === "downloading"
        ? `${d.total ? Math.floor((d.bytes / d.total) * 100) : 0}%`
        : d.status === "queued"
          ? "Na fila"
          : d.status === "paused"
            ? "Em pausa"
            : "Falhou";
