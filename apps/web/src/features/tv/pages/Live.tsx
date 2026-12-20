import { useTV } from "../hooks/state";
import { EmptyState } from "../components/ui";
import { PortalNavigation } from "../components/PortalNavigation";
import { LiveChannels } from "../components/LiveChannels";
import { LivePreview } from "../components/LivePreview";
import { KeysHelp, WORKSPACE_KEYS, useKeysHelp } from "../components/TVKeys";
import { isVirtualFolder, liveFolders } from "../models/folders";
import { openingFolder } from "../models/live-list";
import { toggleHiddenItem } from "../models/helpers";
import type { TVChannel } from "../models/types";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ZAP_DELAY } from "../models/playback-helpers";
import "../styles/live-layout.css";
const PHONE = "(max-width: 760px)";
const watchPhone = (change: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
export default function Live() {
  const tv = useTV();
  const categories = liveFolders(tv.summary, tv.prefs);
  const lastFolder = `zeus-tv-folder:${tv.listId}`;
  const category =
    categories.find((c) => c.id === tv.categoryId) ??
    openingFolder(
      categories,
      localStorage.getItem(lastFolder),
      isVirtualFolder,
    );
  // The address and the search scope follow the folder on screen.
  useEffect(() => {
    if (!category) return;
    localStorage.setItem(lastFolder, category.id);
    if (tv.categoryId !== category.id) tv.setCategory(category.id, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category?.id, lastFolder]);
  // On a phone the preview would play below the list, out of sight.
  const phone = useSyncExternalStore(
    watchPhone,
    () => matchMedia(PHONE).matches,
  );
  const [selected, setSelected] = useState<TVChannel | null>(null);
  // Moving through channels only opens the one the member stops on.
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(previewTimer.current), []);
  // Opening the full player cancels a preview still waiting to start.
  useEffect(() => {
    if (tv.target && !tv.target.inline) clearTimeout(previewTimer.current);
  }, [tv.target]);
  const help = useKeysHelp(!(tv.target && !tv.target.inline));
  const preview =
    category && selected && !tv.prefs.hiddenItems.live.includes(selected.id)
      ? selected
      : null;
  if (!category)
    return (
      <EmptyState
        title="Sem pastas visíveis"
        action={<button onClick={tv.openFolders}>Gerir pastas</button>}
      >
        Mostra pelo menos uma pasta para veres os canais.
      </EmptyState>
    );
  return (
    <section className="tv-live tv-live--workspace">
      <h1 className="tv-visually-hidden">TV</h1>
      <div className="tv-workspace tv-workspace--preview">
        <PortalNavigation
          key="navigation"
          categories={categories}
          selected={category.id}
          onSelect={(id) => {
            setSelected(null);
            tv.setCategory(id);
          }}
          onManage={tv.openFolders}
        />
        <div key="content" className="tv-live-results">
          <LiveChannels
            key={`${tv.listId}:${category.id}`}
            category={category}
            selected={selected?.id}
            onSelect={(channel) => {
              setSelected(channel);
              clearTimeout(previewTimer.current);
              const target = {
                section: "live" as const,
                id: channel.id,
                title: channel.name,
                categoryId: channel.categoryId,
              };
              previewTimer.current = setTimeout(
                () => (phone ? tv.play(target) : tv.preview(target)),
                ZAP_DELAY,
              );
            }}
          />
        </div>
        {phone ? null : preview ? (
          <LivePreview
            key={preview.id}
            channel={preview}
            onHide={() => {
              setSelected(null);
              void tv
                .updatePrefs((p) => toggleHiddenItem(p, "live", preview.id))
                .catch(() => {});
            }}
          />
        ) : (
          <aside
            className="tv-preview tv-preview--idle"
            aria-label="Pré-visualização"
          >
            <div className="tv-preview-screen">
              <p className="tv-preview-start">
                <span>Escolhe um canal para o ver aqui</span>
              </p>
            </div>
          </aside>
        )}
      </div>
      {help.open && <KeysHelp keys={WORKSPACE_KEYS} onClose={help.close} />}
    </section>
  );
}
