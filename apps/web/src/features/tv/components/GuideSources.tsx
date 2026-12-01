import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { tvAPI } from "../services/data";

/** Extra XMLTV guides of one list; stored sources travel only as "#n". */
export function GuideSources({
  listId,
  stored,
  sources,
  onChange,
  fillGaps,
  onFillGaps,
}: {
  listId?: string;
  stored: string[];
  sources: string[];
  onChange: (next: string[]) => void;
  fillGaps: boolean;
  onFillGaps: (next: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const coverage = useQuery({
    queryKey: ["tv", listId, "epg-coverage"],
    enabled: !!listId,
    queryFn: ({ signal }) => tvAPI.coverage(listId!, signal),
    retry: false,
  });
  const label = (source: string) =>
    source.startsWith("#")
      ? (stored[Number(source.slice(1))] ?? source)
      : source.replace(/^https?:\/\//, "").split("?")[0];
  function add() {
    setError("");
    try {
      const url = new URL(draft.trim());
      if (!["http:", "https:"].includes(url.protocol)) throw Error();
      if (sources.some((s) => !s.startsWith("#") && s === url.href))
        return setError("Esta fonte já está na lista.");
      onChange([...sources, url.href]);
      setDraft("");
    } catch {
      setError("Indica um endereço XMLTV HTTP ou HTTPS (.xml ou .xml.gz).");
    }
  }
  const ratio = coverage.data?.channels
    ? coverage.data.withGuide / coverage.data.channels
    : 0;
  return (
    <fieldset className="tv-guide-sources">
      <legend>Guia de programação</legend>
      <p className="tv-guide-sources-hint">
        O guia do fornecedor (ou o URL acima) é o principal. Fontes extra
        completam os canais sem programação.
      </p>
      {sources.map((source, index) => (
        <div className="tv-guide-source" key={source + index}>
          <div>
            <strong>{label(source)}</strong>
            <small>Fonte extra {index + 1}</small>
          </div>
          <button
            type="button"
            onClick={() => onChange(sources.filter((_, i) => i !== index))}
          >
            Remover
          </button>
        </div>
      ))}
      {sources.length < 5 && (
        <div className="tv-guide-source-add">
          <input
            type="url"
            aria-label="Endereço XMLTV extra"
            placeholder="https://… endereço XMLTV (.xml ou .xml.gz)"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <button type="button" onClick={add} disabled={!draft.trim()}>
            Adicionar fonte
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <label className="tv-guide-fill">
        <input
          type="checkbox"
          checked={fillGaps}
          onChange={(e) => onFillGaps(e.target.checked)}
        />
        <span>
          <strong>Preencher lacunas com as outras fontes</strong>
          <small>
            Canais sem programação no guia principal usam as fontes extra, por
            ordem. Desligado, só servem quando o principal falha.
          </small>
        </span>
      </label>
      {coverage.data && (
        <div className="tv-guide-coverage">
          <span>Cobertura</span>
          <span className="tv-preview-bar">
            <i style={{ width: `${ratio * 100}%` }} />
          </span>
          <strong>
            {coverage.data.withGuide} de {coverage.data.channels} canais com
            guia
          </strong>
        </div>
      )}
    </fieldset>
  );
}
