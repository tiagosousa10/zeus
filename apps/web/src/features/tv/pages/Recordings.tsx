import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EmptyState, Skeleton } from "../components/ui";
import { useRecordings } from "../hooks/useRecordings";
import { tvAPI } from "../services/data";
import type { Recording } from "../models/types";
import { useMemberState } from "../../../shared/hooks/session";
import { PlayerChrome } from "../../../shared/player/PlayerChrome";
import { playerSettings } from "../../../shared/player/models";
import { usePlayer } from "../../../shared/player/usePlayer";
import { useTracks } from "../../../shared/player/useTracks";

const GROUPS: { status: Recording["status"]; title: string }[] = [
  { status: "recording", title: "A gravar" },
  { status: "scheduled", title: "Agendadas" },
  { status: "completed", title: "Concluídas" },
  { status: "failed", title: "Falhadas" },
];
const size = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} GB`
    : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const when = (r: Recording) => {
  const day = new Date(r.start).toLocaleDateString("pt-PT", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const time = (t: number) =>
    new Date(t).toLocaleTimeString("pt-PT", {
      hour: "2-digit",
      minute: "2-digit",
    });
  return `${day} · ${time(r.start)} → ${time(r.end)}`;
};

export default function Recordings() {
  const recordings = useRecordings();
  const [playing, setPlaying] = useState<Recording | null>(null);
  const [error, setError] = useState("");
  const all = recordings.recordings;
  const used = all.reduce((total, r) => total + r.size, 0);
  const act = (fn: () => Promise<unknown>) => {
    setError("");
    void fn().catch((e: Error) => setError(e.message));
  };
  return (
    <section className="tv-recordings">
      <h1>Gravações</h1>
      <div className="tv-recordings-stats">
        <span>
          <strong>{all.length}</strong> gravações
        </span>
        <span>
          <strong>{size(used)}</strong> em uso
        </span>
        <span>
          <strong>{all.filter((r) => r.status === "recording").length}</strong>{" "}
          a gravar agora
        </span>
      </div>
      {error && <p role="alert">{error}</p>}
      {recordings.query.isPending ? (
        <Skeleton />
      ) : recordings.query.error ? (
        <EmptyState
          title="Não foi possível carregar as gravações"
          action={
            <button onClick={() => void recordings.query.refetch()}>
              Tentar de novo
            </button>
          }
        />
      ) : !all.length ? (
        <EmptyState title="Ainda não gravaste nada">
          Usa «● Gravar» no leitor ou num programa do Guia.
        </EmptyState>
      ) : (
        GROUPS.map(({ status, title }) => {
          const group = all.filter((r) => r.status === status);
          if (!group.length) return null;
          return (
            <div className="tv-recordings-group" key={status}>
              <h2>{title}</h2>
              {group.map((r) => (
                <article className="tv-recording" key={r.id}>
                  <span className="tv-logo">
                    {r.logo ? (
                      <img src={r.logo} alt="" />
                    ) : (
                      r.channelName.slice(0, 3)
                    )}
                  </span>
                  <div>
                    <strong>
                      {r.title}
                      {r.status === "recording" && (
                        <span className="tv-rec-badge">A gravar</span>
                      )}
                    </strong>
                    <small>
                      {r.channelName} · {when(r)}
                      {r.size > 0 && ` · ${size(r.size)}`}
                      {r.error && ` · ${r.error}`}
                    </small>
                  </div>
                  <div className="tv-recording-actions">
                    {r.status === "completed" && (
                      <button
                        className="tv-primary"
                        onClick={() => setPlaying(r)}
                      >
                        ▶ Ver
                      </button>
                    )}
                    {r.status === "recording" && (
                      <button onClick={() => act(() => recordings.stop(r))}>
                        ■ Parar
                      </button>
                    )}
                    {r.status === "scheduled" ? (
                      <button onClick={() => act(() => recordings.stop(r))}>
                        Cancelar
                      </button>
                    ) : (
                      r.status !== "recording" && (
                        <button
                          aria-label={`Apagar ${r.title}`}
                          onClick={() => act(() => recordings.remove(r))}
                        >
                          Apagar
                        </button>
                      )
                    )}
                  </div>
                </article>
              ))}
            </div>
          );
        })
      )}
      {playing && (
        <RecordingPlayer recording={playing} onClose={() => setPlaying(null)} />
      )}
    </section>
  );
}

/** Recordings are local files: the shared player with a plain <video>. */
function RecordingPlayer({
  recording,
  onClose,
}: {
  recording: Recording;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    host = useRef<HTMLDivElement>(null),
    hls = useRef(null);
  const { state } = useMemberState();
  const tracks = useTracks({
    video,
    hls,
    contentKey: `recording:${recording.id}`,
  });
  const player = usePlayer({
    video,
    host,
    settings: playerSettings(state.preferences),
    tracks,
    onBack: onClose,
    media: { title: recording.title, artist: recording.channelName },
  });
  return createPortal(
    <PlayerChrome
      player={player}
      tracks={tracks}
      host={host}
      video={video}
      tv
      className="tv-recording-player"
      title={recording.title}
      subtitle={`${recording.channelName} · gravação`}
      onBack={onClose}
      backLabel="Voltar às gravações"
      onClose={onClose}
    >
      <video
        ref={video}
        src={tvAPI.recordingFile(recording.id)}
        autoPlay
        playsInline
        tabIndex={-1}
      />
    </PlayerChrome>,
    document.body,
  );
}
