import { Nav } from "../../shell/components/ModuleNav";
import type { ReactNode } from "react";
import { TVProvider, useTV } from "../hooks/state";
import Live from "./Live";
import Playback from "./Playback";
import Guide from "./Guide";
import Catalog from "./Catalog";
import Details from "./Details";
import Search from "./Search";
import Folders from "./Folders";
import Lists from "./Lists";
import Recordings from "./Recordings";
import Multi from "./Multi";
import Downloads from "./Downloads";
import { useDownloads } from "../hooks/useDownloads";
import { EmptyState, Skeleton } from "../components/ui";
import { sectionNames } from "../models/helpers";
import "../styles/tv.css";
export interface TVModules {
  catalog?: ReactNode;
  detail?: ReactNode;
  playback?: ReactNode;
  guide?: ReactNode;
}
export function TVApp({ modules = {} }: { modules?: TVModules }) {
  const tv = useTV();
  const downloads = useDownloads();
  const sections = (["live", "series", "movie"] as const).filter(
    (s) => tv.summary?.sections[s] && (s === "live" || modules.catalog),
  );
  const showDownloads = downloads.enabled && !!modules.catalog;
  return (
    <div className="tv-app">
      <Nav
        module="tv"
        className="tv-header"
        onTVSettings={tv.openLists}
        sections={
          // One section alone is not a choice.
          sections.length + (showDownloads ? 1 : 0) > 1 ? (
            <nav
              className="tv-capsule tv-sections app-header-sections"
              aria-label="Secções da TV"
            >
              {sections.map((s) => (
                <button
                  key={s}
                  aria-current={
                    tv.section === s && !tv.view.downloads ? "page" : undefined
                  }
                  onClick={() => tv.setSection(s)}
                >
                  {sectionNames[s]}
                </button>
              ))}
              {showDownloads && (
                <button
                  aria-current={tv.view.downloads ? "page" : undefined}
                  onClick={() =>
                    tv.navigate({ section: tv.section, downloads: true })
                  }
                >
                  ⬇ Downloads
                </button>
              )}
            </nav>
          ) : (
            <></>
          )
        }
      />
      <main className="tv-main">
        {modules.guide &&
          tv.list &&
          tv.section === "live" &&
          !tv.view.detailId && (
            <div className="tv-toolbar tv-view-switch">
              <button
                aria-pressed={!tv.view.guide && !tv.view.recordings}
                onClick={() => tv.navigate({ section: "live" })}
              >
                Pastas
              </button>
              <button
                aria-pressed={!!tv.view.guide}
                onClick={() => tv.navigate({ section: "live", guide: true })}
              >
                Guia
              </button>
              <button
                aria-pressed={!!tv.view.recordings}
                onClick={() =>
                  tv.navigate({ section: "live", recordings: true })
                }
              >
                Gravações
              </button>
              <button
                onClick={() => tv.navigate({ section: "live", multi: true })}
              >
                Multi-ecrã
              </button>
            </div>
          )}
        {tv.error && <p role="alert">{tv.error}</p>}
        {tv.loading ? (
          <Skeleton />
        ) : tv.stateError ? (
          <EmptyState title="Não foi possível carregar a tua TV">
            Recarrega a página para tentar de novo.
          </EmptyState>
        ) : !tv.list ? (
          <div className="tv-no-lists">
            <img src="/art/img/zeus-6.webp" alt="" />
            <div>
              <h1>Liga a tua lista IPTV</h1>
              <p>
                Junta a lista do teu fornecedor para veres aqui os teus canais,
                filmes e séries.
              </p>
              <button className="tv-primary" onClick={tv.openLists}>
                Adicionar lista IPTV
              </button>
            </div>
          </div>
        ) : tv.summaryQuery.isPending ? (
          <Skeleton />
        ) : tv.summaryQuery.error ? (
          <EmptyState
            title="Não foi possível carregar a lista"
            action={
              <button onClick={() => void tv.summaryQuery.refetch()}>
                Tentar de novo
              </button>
            }
          >
            {tv.summaryQuery.error.message} Verifica a ligação ao fornecedor e
            tenta novamente.
          </EmptyState>
        ) : tv.view.detailId && modules.detail ? (
          modules.detail
        ) : tv.view.downloads && modules.catalog ? (
          <Downloads />
        ) : tv.view.recordings && modules.guide ? (
          <Recordings />
        ) : tv.view.guide && modules.guide ? (
          modules.guide
        ) : tv.section === "live" ? (
          <Live />
        ) : (
          modules.catalog || (
            <EmptyState title="Escolhe uma secção disponível" />
          )
        )}
      </main>
      {tv.view.multi && tv.list && tv.summary && modules.guide && <Multi />}
      {tv.target && !tv.view.multi && modules.playback}
      {tv.modal === "search" && <Search />}
      {tv.modal === "folders" && <Folders />}
      {tv.modal === "lists" && <Lists />}
    </div>
  );
}
export default function TV() {
  return (
    <TVProvider>
      <TVApp
        modules={{
          catalog: <Catalog />,
          detail: <Details />,
          playback: <Playback />,
          guide: <Guide />,
        }}
      />
    </TVProvider>
  );
}
