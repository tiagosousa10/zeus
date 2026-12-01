import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { tvAPI } from "../services/data";
import { useTV } from "../hooks/state";
import { Modal, Outline } from "../components/ui";
import {
  sectionNames,
  toggleHiddenItem,
  togglePinned,
  toggleVisibility,
} from "../models/helpers";
import type { Section } from "../models/types";
export default function Folders() {
  const tv = useTV(),
    [section, setSection] = useState<Section>(tv.section),
    [hiddenTab, setHiddenTab] = useState(false),
    [drag, setDrag] = useState<string | null>(null),
    [error, setError] = useState("");
  const categories = tv.summary?.sections[section]?.categories || [];
  const hiddenCount = tv.prefs.hiddenItems.live.length;
  const hidden = useQuery({
    queryKey: ["tv", tv.listId, "hidden-items", tv.visibility],
    enabled: hiddenTab,
    queryFn: ({ signal }) => tvAPI.hidden(tv.listId, "live", signal),
  });
  async function change(fn: Parameters<typeof tv.updatePrefs>[0]) {
    try {
      await tv.updatePrefs(fn);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function move(id: string, to: number) {
    const order = categories.map((c) => c.id),
      from = order.indexOf(id);
    if (to < 0 || to >= order.length) return;
    order.splice(from, 1);
    order.splice(to, 0, id);
    void change((p) => ({
      ...p,
      order: { ...p.order, [section]: order },
      pinned: {
        ...p.pinned,
        [section]: order.filter((x) => p.pinned[section].includes(x)),
      },
    }));
  }
  return (
    <Modal title="Gerir pastas" onClose={tv.closeModal}>
      <p>Os teus portais, à tua maneira. Fixa até quatro por secção.</p>
      <div className="tv-toolbar">
        {(["live", "series", "movie"] as const)
          .filter((s) => tv.summary?.sections[s])
          .map((s) => (
            <button
              key={s}
              aria-pressed={!hiddenTab && section === s}
              onClick={() => {
                setHiddenTab(false);
                setSection(s);
              }}
            >
              {sectionNames[s]}
            </button>
          ))}
        <button aria-pressed={hiddenTab} onClick={() => setHiddenTab(true)}>
          Canais escondidos · {hiddenCount}
        </button>
      </div>
      {hiddenTab && (
        <div className="tv-folder-list">
          {hidden.isPending ? (
            <p role="status">A carregar…</p>
          ) : hidden.error ? (
            <p role="alert">
              Não foi possível carregar os canais escondidos.{" "}
              <button onClick={() => void hidden.refetch()}>
                Tentar de novo
              </button>
            </p>
          ) : !hidden.data?.length ? (
            <p>Não tens canais escondidos.</p>
          ) : (
            <>
              {hidden.data.map((item) => (
                <article className="tv-folder" key={item.id}>
                  <span className="tv-logo">
                    {item.logo ? (
                      <img src={item.logo} alt="" />
                    ) : (
                      item.name.slice(0, 3)
                    )}
                  </span>
                  <div>
                    <strong>{item.name}</strong>
                    <small>{item.category}</small>
                  </div>
                  <button
                    onClick={() =>
                      void change((p) => toggleHiddenItem(p, "live", item.id))
                    }
                  >
                    Mostrar
                  </button>
                </article>
              ))}
              <button
                onClick={() =>
                  void change((p) => ({
                    ...p,
                    hiddenItems: { ...p.hiddenItems, live: [] },
                  }))
                }
              >
                Mostrar todos
              </button>
            </>
          )}
        </div>
      )}
      <div className="tv-folder-list" hidden={hiddenTab}>
        {categories.map((c, i) => (
          <article
            className="tv-folder"
            key={c.id}
            draggable
            onDragStart={() => setDrag(c.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag) move(drag, i);
              setDrag(null);
            }}
          >
            <span className="tv-drag" aria-hidden="true">
              ⠿
            </span>
            <div>
              <strong>{c.name}</strong>
              <small>
                {c.hidden ? "Escondida" : `${c.count} canais e conteúdos`}
              </small>
            </div>
            <Outline>{c.count}</Outline>
            <button
              aria-label={`Mover ${c.name} para cima`}
              disabled={!i}
              onClick={() => move(c.id, i - 1)}
            >
              ↑
            </button>
            <button
              aria-label={`Mover ${c.name} para baixo`}
              disabled={i === categories.length - 1}
              onClick={() => move(c.id, i + 1)}
            >
              ↓
            </button>
            <button
              aria-label={`Fixar ${c.name}`}
              aria-pressed={c.pinned}
              onClick={() => void change((p) => togglePinned(p, section, c.id))}
            >
              ★
            </button>
            <button
              className="tv-switch"
              role="switch"
              aria-checked={!c.hidden}
              aria-label={`Mostrar ${c.name}`}
              onClick={() =>
                void change((p) =>
                  toggleVisibility(
                    p,
                    section,
                    c.id,
                    c.hidden && !tv.prefs.hidden[section].includes(c.id),
                  ),
                )
              }
            />
          </article>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <button className="tv-primary" onClick={tv.closeModal}>
        Concluído
      </button>
    </Modal>
  );
}
