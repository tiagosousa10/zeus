import { useCallback, useEffect, useRef, useState } from "react";
import { useMemberState } from "../../../shared/hooks/session";
import {
  appSettings,
  setTimeFormat,
  startupPath,
} from "../../../shared/models/settings";
import { useRemoteNavigation } from "../../../shared/navigation/useRemoteNavigation";
import { openUniversalSearch } from "./UniversalSearch";
import "../../../shared/styles/navigation.css";

const STARTED = "zeus-started";
const KEYS: [string, string][] = [
  ["Mover", "↑ ↓ ← → · D-pad"],
  ["Abrir / escolher", "Enter · A"],
  ["Voltar", "Backspace · B"],
  ["Secção seguinte / anterior", "Tab · ⇧Tab · RB · LB"],
  ["Pesquisar", "⌘K · Y"],
  ["Definições", "Menu"],
  ["Esta ajuda", "?"],
];

/** After signing in, "/" opens the member's startup page again. */
export function enterHome(replace = false) {
  sessionStorage.removeItem(STARTED);
  if (replace) location.replace("/");
  else location.assign("/");
}

/** Applies the member's interface choices everywhere and owns remote navigation. */
export function AppPreferences() {
  const member = useMemberState();
  const settings = appSettings(member.state.preferences);
  const [help, setHelp] = useState(false);
  setTimeFormat(settings.timeFormat);
  useEffect(() => {
    const root = document.documentElement;
    if (settings.uiScale === 1) root.style.removeProperty("zoom");
    else root.style.setProperty("zoom", String(settings.uiScale));
    if (settings.motion === "system") delete root.dataset.motion;
    else root.dataset.motion = settings.motion;
  }, [settings.uiScale, settings.motion]);
  // "/" opens the page the member chose, once per visit.
  const loaded = !member.loading && !!member.state.onboardingDone;
  useEffect(() => {
    if (!loaded || location.pathname !== "/") return;
    if (sessionStorage.getItem(STARTED)) return;
    sessionStorage.setItem(STARTED, "1");
    const path = startupPath(settings.startupPage);
    if (path !== "/portal") location.replace(path);
  }, [loaded, settings.startupPage]);
  const showHelp = useCallback(() => setHelp(true), []);
  const settingsPage = useCallback(() => location.assign("/definicoes"), []);
  useRemoteNavigation(
    settings.remoteNav,
    showHelp,
    openUniversalSearch,
    settingsPage,
  );
  return help ? <KeysHelp onClose={() => setHelp(false)} /> : null;
}

function KeysHelp({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const keys = (e: KeyboardEvent) => {
      // Only this dialog closes; whatever is below stays as it was.
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab") {
        e.preventDefault();
        close.current?.focus();
      }
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      previous?.focus();
    };
  }, [onClose]);
  return (
    <div
      className="z-keys-help"
      role="dialog"
      aria-modal="true"
      aria-label="Comando e teclado"
    >
      <div>
        <header>
          <h2>Comando e teclado</h2>
          <button ref={close} aria-label="Fechar ajuda" onClick={onClose}>
            ✕
          </button>
        </header>
        <dl>
          {KEYS.map(([label, key]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <kbd>{key}</kbd>
              </dd>
            </div>
          ))}
        </dl>
        <p>No leitor valem os atalhos do leitor; abre-os com «?» lá dentro.</p>
      </div>
    </div>
  );
}
