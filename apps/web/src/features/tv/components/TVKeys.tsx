import { useEffect, useState } from "react";
import { isTyping } from "../../../shared/navigation/spatial";
import { Modal, hasOpenModal } from "./ui";

export const WORKSPACE_KEYS: [string, string][] = [
  ["Mudar de canal", "↑ ↓"],
  ["Saltar uma página", "PgUp PgDn"],
  ["Primeiro / último canal", "Home End"],
  ["Pré-visualizar", "Espaço"],
  ["Ecrã inteiro", "Enter"],
  ["Favorito", "F"],
  ["Ir para o canal número", "0–9"],
  ["Esta ajuda", "?"],
];
export const GUIDE_KEYS: [string, string][] = [
  ["Mudar de programa", "← → ↑ ↓"],
  ["Avançar / recuar na grelha", "PgUp PgDn"],
  ["Escolher; outra vez para ver", "Enter"],
  ["Esta ajuda", "?"],
];

/** Opens the page's key list with «?», unless the full player owns the keys. */
export function useKeysHelp(enabled: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    // On document, so it runs before the app-wide remote help on window.
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.defaultPrevented || hasOpenModal()) return;
      const target = document.activeElement;
      if (isTyping(target) || target?.closest(".zp")) return;
      e.preventDefault();
      setOpen(true);
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [enabled]);
  return { open, close: () => setOpen(false) };
}

export function KeysHelp({
  keys,
  onClose,
}: {
  keys: [string, string][];
  onClose: () => void;
}) {
  return (
    <Modal title="Atalhos" onClose={onClose} className="tv-keys">
      <dl>
        {keys.map(([label, key]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <kbd>{key}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
