import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { tvAPI } from "../services/data";
import type { Programme, Recording } from "../models/types";

/** A future programme is recorded with a minute before and two after. */
export const RECORD_BEFORE = 60_000;
export const RECORD_AFTER = 120_000;

export function useRecordings() {
  const client = useQueryClient();
  const [notice, setNotice] = useState("");
  const query = useQuery({
    queryKey: ["recordings"],
    queryFn: ({ signal }) => tvAPI.recordings(signal),
    // While something records or waits to, sizes and states keep changing.
    refetchInterval: (q) =>
      q.state.data?.some(
        (r) => r.status === "recording" || r.status === "scheduled",
      )
        ? 5000
        : false,
  });
  const refresh = () => client.invalidateQueries({ queryKey: ["recordings"] });
  const recordings = query.data ?? [];
  const pending = (r: Recording, listId: string, channelId: string) =>
    r.listId === listId &&
    r.channelId === channelId &&
    (r.status === "scheduled" || r.status === "recording");
  /** The recording of a channel happening now (just created ones included). */
  const active = (listId: string, channelId: string, now = Date.now()) =>
    recordings.find(
      (r) => pending(r, listId, channelId) && r.start <= now + 60_000,
    );
  /** The recording that overlaps a programme, scheduled or running. */
  const forProgramme = (listId: string, channelId: string, p: Programme) =>
    recordings.find(
      (r) =>
        pending(r, listId, channelId) && r.start < p.stop && r.end > p.start,
    );
  async function record(input: Parameters<typeof tvAPI.record>[0]) {
    setNotice("");
    try {
      const result = await tvAPI.record(input);
      if (result.warning) setNotice(result.warning);
      return result.recording;
    } catch (error) {
      setNotice((error as Error).message);
      throw error;
    } finally {
      await refresh();
    }
  }
  async function stop(recording: Recording) {
    await tvAPI.stopRecording(recording.id).finally(refresh);
  }
  async function remove(recording: Recording) {
    await tvAPI.deleteRecording(recording.id).finally(refresh);
  }
  return {
    query,
    recordings,
    active,
    forProgramme,
    record,
    stop,
    remove,
    notice,
    clearNotice: () => setNotice(""),
  };
}
