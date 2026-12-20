import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Page } from "../../shell/components/Layout";
import { useMemberState } from "../../../shared/hooks/session";
import { useMotorStatus } from "../../motor/hooks/motor-status";
import {
  UI_SCALE,
  appSettings,
  type AppSettings,
} from "../../../shared/models/settings";
import {
  DEFAULT_SETTINGS,
  playerSettings,
  type PlayerSettings,
} from "../../../shared/player/models";
import {
  subtitleStyle,
  subtitleVariables,
} from "../../../shared/player/subtitles";
import { SubtitlePresets } from "../../../shared/player/PlayerChrome";
import "../../../shared/player/player.css";
import "../styles/settings.css";

type Prefs = Record<string, unknown>;
interface Row {
  id: string;
  label: string;
  hint?: string;
  control: ReactNode;
}
interface Section {
  id: string;
  group: string;
  title: string;
  icon: string;
  lead: string;
  rows: Row[];
}

const plain = (v: string) =>
  v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-PT");

function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <div className="st-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          role="radio"
          aria-checked={v === value}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Switch({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      className="st-switch"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={() => onChange(!on)}
    />
  );
}

function Chips({
  label,
  chosen,
  options,
  onChange,
}: {
  label: string;
  chosen: string[];
  options: [string, string][];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="st-chips" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={id}
          aria-pressed={chosen.includes(id)}
          onClick={() => {
            if (chosen.length === 1 && chosen.includes(id)) return;
            onChange(
              chosen.includes(id)
                ? chosen.filter((c) => c !== id)
                : [...chosen, id],
            );
          }}
        >
          {chosen.includes(id) && <span>{chosen.indexOf(id) + 1}</span>}
          {text}
        </button>
      ))}
    </div>
  );
}

/** Clearing asks once more before anything is lost. */
function Clear({
  label,
  onClear,
}: {
  label: string;
  onClear: () => Promise<unknown> | void;
}) {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  if (done) return <span className="st-done">Limpo ✓</span>;
  return asking ? (
    <span className="st-confirm">
      <button
        className="st-danger"
        onClick={async () => {
          await onClear();
          setAsking(false);
          setDone(true);
        }}
      >
        Confirmar
      </button>
      <button onClick={() => setAsking(false)}>Cancelar</button>
    </span>
  ) : (
    <button
      className="st-danger"
      aria-label={`Limpar ${label}`}
      onClick={() => setAsking(true)}
    >
      Limpar
    </button>
  );
}

function KeyForm({
  label,
  value,
  pattern,
  hint,
  onSave,
  extra,
}: {
  label: string;
  value: string;
  pattern: RegExp;
  hint: string;
  onSave: (value: string) => Promise<unknown>;
  extra?: ReactNode;
}) {
  const [text, setText] = useState(value);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => setText(value), [value]);
  return (
    <form
      className="st-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (text && !pattern.test(text)) {
          setError(hint);
          return;
        }
        setError("");
        await onSave(text);
        setSaved(true);
      }}
    >
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        value={text}
        onChange={(e) => {
          setSaved(false);
          setText(e.target.value.trim());
        }}
      />
      {extra}
      <button>Guardar</button>
      {error && <small role="alert">{error}</small>}
      {saved && <small>Guardado de forma cifrada.</small>}
    </form>
  );
}

function OpenSubtitlesForm({
  prefs,
  save,
}: {
  prefs: Prefs;
  save: (patch: Prefs) => Promise<unknown>;
}) {
  const os = (prefs.openSubtitles ?? {}) as {
    key?: string;
    username?: string;
    passwordSet?: boolean;
  };
  const [user, setUser] = useState(os.username ?? "");
  const [password, setPassword] = useState("");
  useEffect(() => setUser(os.username ?? ""), [os.username]);
  return (
    <KeyForm
      label="Chave da API do OpenSubtitles"
      value={os.key ?? ""}
      pattern={/^[A-Za-z0-9]{16,64}$/}
      hint="A chave do OpenSubtitles não parece válida."
      onSave={(key) =>
        save({
          openSubtitles: key
            ? {
                key,
                ...(user ? { username: user } : {}),
                ...(user && password ? { password } : {}),
              }
            : undefined,
        }).then(() => setPassword(""))
      }
      extra={
        <>
          <input
            aria-label="Utilizador do OpenSubtitles (opcional)"
            placeholder="Utilizador (opcional)"
            autoComplete="off"
            value={user}
            onChange={(e) => setUser(e.target.value.trim())}
          />
          <input
            type="password"
            aria-label="Palavra-passe do OpenSubtitles"
            placeholder={
              os.passwordSet ? "Palavra-passe guardada" : "Palavra-passe"
            }
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </>
      }
    />
  );
}

export default function Settings() {
  const member = useMemberState();
  const prefs = member.state.preferences as Prefs;
  const app = appSettings(prefs);
  const player = playerSettings(prefs);
  const motor = useMotorStatus();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(
    () => location.hash.slice(1) || "aparencia",
  );
  const [cacheSize, setCacheSize] = useState<number>();
  useEffect(() => {
    void window.zeusApp?.cacheSize().then(setCacheSize);
  }, []);
  const save = (patch: Prefs) =>
    member.save({ preferences: { ...member.state.preferences, ...patch } });
  const setApp = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) =>
    void save({ [key]: value });
  const setPlayer = <K extends keyof PlayerSettings>(
    key: K,
    value: PlayerSettings[K],
  ) => void save({ player: { ...player, [key]: value } });
  const tv = (member.state.tv ?? {}) as Record<string, Prefs>;
  const lists = Object.values(tv);
  const count = (pick: (p: Prefs) => number) =>
    lists.reduce((n, p) => n + pick(p), 0);
  const historyCount = count(
    (p) =>
      Object.keys((p.progress as object) ?? {}).filter((k) =>
        /^(movie|series):/.test(k),
      ).length,
  );
  const favorites = count((p) =>
    Object.values((p.favorites as Record<string, string[]>) ?? {}).reduce(
      (n, ids) => n + ids.length,
      0,
    ),
  );
  const watched = count((p) => Object.keys((p.watched as object) ?? {}).length);
  const changeTV = (fn: (p: Prefs) => Prefs) =>
    member.save({
      tv: Object.fromEntries(
        Object.entries(tv).map(([id, p]) => [id, fn(p)]),
      ) as never,
    });
  const style = subtitleStyle(prefs);
  const languages = (key: string, fallback: string[]) =>
    (prefs[key] as string[] | undefined) ?? fallback;

  const sections: Section[] = [
    {
      id: "aparencia",
      group: "Geral",
      title: "Aparência",
      icon: "◐",
      lead: "Como o Zeus se vê neste dispositivo.",
      rows: [
        {
          id: "scale",
          label: "Tamanho da interface",
          hint: "Para ver ao longe na TV ou mais compacto no portátil.",
          control: (
            <div className="st-scale">
              <button
                aria-label="Interface mais pequena"
                disabled={app.uiScale <= UI_SCALE.min}
                onClick={() =>
                  setApp(
                    "uiScale",
                    Math.round((app.uiScale - UI_SCALE.step) * 100) / 100,
                  )
                }
              >
                −
              </button>
              <output>{Math.round(app.uiScale * 100)}%</output>
              <button
                aria-label="Interface maior"
                disabled={app.uiScale >= UI_SCALE.max}
                onClick={() =>
                  setApp(
                    "uiScale",
                    Math.round((app.uiScale + UI_SCALE.step) * 100) / 100,
                  )
                }
              >
                +
              </button>
            </div>
          ),
        },
        {
          id: "motion",
          label: "Movimento",
          hint: "Reduz animações e transições.",
          control: (
            <Seg
              label="Movimento"
              value={app.motion}
              options={[
                ["system", "Sistema"],
                ["reduce", "Reduzido"],
              ]}
              onChange={(v) => setApp("motion", v)}
            />
          ),
        },
        {
          id: "remote",
          label: "Navegação por comando",
          hint: "Setas, Enter e voltar em todo o Zeus; comandos de jogo por USB ou Bluetooth. «?» mostra a ajuda.",
          control: (
            <Switch
              label="Navegação por comando"
              on={app.remoteNav}
              onChange={(v) => setApp("remoteNav", v)}
            />
          ),
        },
      ],
    },
    {
      id: "regiao",
      group: "Geral",
      title: "Região e hora",
      icon: "⌚",
      lead: "Horas e idioma do conteúdo.",
      rows: [
        {
          id: "time",
          label: "Formato da hora",
          hint: "No guia, no leitor e nas gravações.",
          control: (
            <Seg
              label="Formato da hora"
              value={app.timeFormat}
              options={[
                ["24", "24 h"],
                ["12", "12 h"],
              ]}
              onChange={(v) => setApp("timeFormat", v)}
            />
          ),
        },
        {
          id: "language",
          label: "Idioma do conteúdo",
          hint: "Títulos, sinopses e elencos do TMDB.",
          control: (
            <Seg
              label="Idioma do conteúdo"
              value={String(prefs.language ?? "pt-PT")}
              options={[
                ["pt-PT", "Português"],
                ["en-US", "English"],
                ["es-ES", "Español"],
              ]}
              onChange={(language) => void save({ language })}
            />
          ),
        },
      ],
    },
    {
      id: "arranque",
      group: "Geral",
      title: "Arranque",
      icon: "⏻",
      lead: "O que abre quando entras no Zeus.",
      rows: [
        {
          id: "startup",
          label: "Página inicial",
          control: (
            <Seg
              label="Página inicial"
              value={app.startupPage}
              options={[
                ["portal", "Portal"],
                ["cinema", "Cinema"],
                ["tv", "TV"],
                ["tv-last", "Último canal"],
                ["tv-guide", "Guia"],
              ]}
              onChange={(v) => setApp("startupPage", v)}
            />
          ),
        },
      ],
    },
    {
      id: "inicio",
      group: "Geral",
      title: "Início",
      icon: "⌂",
      lead: "O que aparece nas páginas iniciais.",
      rows: [
        {
          id: "previews",
          label: "Pré-visualizações ao passar o rato",
          hint: "No Cinema.",
          control: (
            <Switch
              label="Pré-visualizações ao passar o rato"
              on={prefs.previews !== false}
              onChange={(previews) => void save({ previews })}
            />
          ),
        },
        {
          id: "discover",
          label: "Linhas do Descobrir",
          hint: "Escolhem-se em TV › Filmes ou Séries › ⚙ Personalizar, por lista.",
          control: (
            <a className="st-link" href="/tv#section=movie">
              Abrir
            </a>
          ),
        },
      ],
    },
    {
      id: "leitor",
      group: "Ver",
      title: "Leitor",
      icon: "▶",
      lead: "Igual no Cinema e na TV.",
      rows: [
        {
          id: "seek",
          label: "Saltar com ← →",
          control: (
            <Seg
              label="Saltar com ← →"
              value={player.seekSeconds}
              options={[5, 10, 15, 30].map((s) => [s, `${s} s`])}
              onChange={(v) => setPlayer("seekSeconds", v)}
            />
          ),
        },
        {
          id: "hide",
          label: "Esconder controlos após",
          control: (
            <Seg
              label="Esconder controlos após"
              value={player.controlsHideSeconds}
              options={[2, 3.5, 5, 8].map((s) => [
                s,
                `${String(s).replace(".", ",")} s`,
              ])}
              onChange={(v) => setPlayer("controlsHideSeconds", v)}
            />
          ),
        },
        {
          id: "upnext",
          label: "Contagem do próximo episódio",
          control: (
            <Seg
              label="Contagem do próximo episódio"
              value={player.upNextSeconds}
              options={[5, 10, 20].map((s) => [s, `${s} s`])}
              onChange={(v) => setPlayer("upNextSeconds", v)}
            />
          ),
        },
        {
          id: "autoplay",
          label: "Reproduzir o episódio seguinte automaticamente",
          control: (
            <Switch
              label="Reproduzir o episódio seguinte automaticamente"
              on={prefs.autoplay !== false}
              onChange={(autoplay) => void save({ autoplay })}
            />
          ),
        },
        ...(
          [
            ["clickToPause", "Clique pausa"],
            ["doubleClickFullscreen", "Duplo clique em ecrã inteiro"],
            ["wheelVolume", "Roda do rato muda o volume"],
            ["miniPlayer", "Mini-leitor ao navegar"],
          ] as const
        ).map(([key, label]) => ({
          id: key,
          label,
          control: (
            <Switch
              label={label}
              on={player[key]}
              onChange={(v) => setPlayer(key, v)}
            />
          ),
        })),
        {
          id: "audio",
          label: "Idiomas de áudio",
          hint: "Por ordem de preferência.",
          control: (
            <Chips
              label="Idiomas de áudio"
              chosen={languages("audioLanguages", [
                String(prefs.language ?? "pt-PT"),
                "original",
              ])}
              options={[
                ["pt-PT", "Português"],
                ["original", "Original"],
                ["en", "Inglês"],
                ["es", "Espanhol"],
                ["fr", "Francês"],
              ]}
              onChange={(audioLanguages) => void save({ audioLanguages })}
            />
          ),
        },
        {
          id: "reset-player",
          label: "Repor o leitor",
          hint: "Volta aos valores de origem.",
          control: (
            <button
              className="st-link"
              onClick={() => void save({ player: DEFAULT_SETTINGS })}
            >
              Repor
            </button>
          ),
        },
      ],
    },
    {
      id: "legendas",
      group: "Ver",
      title: "Legendas",
      icon: "CC",
      lead: "Idiomas, aparência e legendas online.",
      rows: [
        {
          id: "sub-languages",
          label: "Idiomas das legendas",
          hint: "Por ordem de preferência.",
          control: (
            <Chips
              label="Idiomas das legendas"
              chosen={languages("subtitleLanguages", [
                String(prefs.language ?? "pt-PT"),
              ])}
              options={[
                ["pt-PT", "Português (Portugal)"],
                ["pt-BR", "Português (Brasil)"],
                ["en", "Inglês"],
                ["es", "Espanhol"],
              ]}
              onChange={(subtitleLanguages) => void save({ subtitleLanguages })}
            />
          ),
        },
        {
          id: "sub-style",
          label: "Estilo das legendas",
          hint: "Ajuste fino no leitor, em Legendas › Estilo das legendas.",
          control: (
            <div className="st-substyle">
              <SubtitlePresets
                style={style}
                onChange={(subtitleStyle) => void save({ subtitleStyle })}
              />
              <p
                className="st-preview"
                aria-label="Pré-visualização das legendas"
                style={subtitleVariables(style)}
              >
                <span>
                  Ninguém atravessa estas portas sem o meu consentimento.
                </span>
              </p>
            </div>
          ),
        },
        {
          id: "opensubtitles",
          label: "Legendas online (OpenSubtitles)",
          hint: "Chave da API e conta opcional: 5 downloads por dia sem conta, 20 com conta gratuita.",
          control: <OpenSubtitlesForm prefs={prefs} save={save} />,
        },
      ],
    },
    {
      id: "streaming",
      group: "Ver",
      title: "Streaming",
      icon: "≋",
      lead: "Como os canais chegam ao leitor.",
      rows: [
        {
          id: "buffer",
          label: "Buffer dos canais",
          hint: "Mais segundos aguentam melhor ligações fracas, mas atrasam o directo.",
          control: (
            <Seg
              label="Buffer dos canais"
              value={app.bufferSeconds}
              options={[10, 30, 60].map(
                (s) => [s, `${s} s`] as [10 | 30 | 60, string],
              )}
              onChange={(v) => setApp("bufferSeconds", v)}
            />
          ),
        },
        {
          id: "format",
          label: "Formato preferido",
          hint: "Compatível converte no servidor e funciona em mais canais.",
          control: (
            <Seg
              label="Formato preferido"
              value={app.streamFormat}
              options={[
                ["auto", "Automático"],
                ["compat", "Compatível"],
              ]}
              onChange={(v) => setApp("streamFormat", v)}
            />
          ),
        },
      ],
    },
    {
      id: "fontes",
      group: "Ver",
      title: "Fontes",
      icon: "⇄",
      lead: "Quando um canal ou filme falha.",
      rows: [
        {
          id: "failover",
          label: "Trocar para outra lista quando falha",
          hint: "Procura o mesmo conteúdo nas tuas outras listas, até 2 vezes.",
          control: (
            <Switch
              label="Trocar para outra lista quando falha"
              on={app.sourceFailover}
              onChange={(v) => setApp("sourceFailover", v)}
            />
          ),
        },
      ],
    },
    {
      id: "ao-vivo",
      group: "TV e guia",
      title: "Ao vivo",
      icon: "📺",
      lead: "Ao abrir a TV e as pastas de canais.",
      rows: [
        {
          id: "tv-start",
          label: "Ao abrir a TV",
          control: (
            <Seg
              label="Ao abrir a TV"
              value={app.tvStart}
              options={[
                ["portals", "Portais"],
                ["last", "Último canal"],
                ["guide", "Guia"],
              ]}
              onChange={(v) => setApp("tvStart", v)}
            />
          ),
        },
        {
          id: "folders",
          label: "Pastas, ordem e canais escondidos",
          hint: "Em TV › Ao vivo › Gerir pastas, por lista.",
          control: (
            <a className="st-link" href="/tv#section=live">
              Abrir
            </a>
          ),
        },
      ],
    },
    {
      id: "guia",
      group: "TV e guia",
      title: "Guia",
      icon: "▦",
      lead: "O guia de programas.",
      rows: [
        {
          id: "epg-refresh",
          label: "Actualizar o guia",
          hint: "O servidor volta a ler os guias XMLTV.",
          control: (
            <Seg
              label="Actualizar o guia"
              value={app.epgRefreshHours}
              options={[1, 6, 12, 24].map(
                (h) =>
                  [h, `${h} h`] as [AppSettings["epgRefreshHours"], string],
              )}
              onChange={(v) => setApp("epgRefreshHours", v)}
            />
          ),
        },
        {
          id: "epg-sources",
          label: "Fontes do guia",
          hint: "Guias extra e preencher lacunas, em TV › Configuração.",
          control: (
            <a className="st-link" href="/tv#section=live&lists=1">
              Abrir
            </a>
          ),
        },
      ],
    },
    {
      id: "listas",
      group: "Listas e conta",
      title: "Listas",
      icon: "☰",
      lead: "As tuas listas IPTV.",
      rows: [
        {
          id: "lists",
          label: "Listas IPTV",
          hint: "Adicionar, editar e actualizar listas.",
          control: (
            <a className="st-link" href="/tv#section=live&lists=1">
              Abrir
            </a>
          ),
        },
      ],
    },
    {
      id: "metadados",
      group: "Listas e conta",
      title: "Metadados",
      icon: "ⓘ",
      lead: "Cartazes, sinopses e elencos.",
      rows: [
        {
          id: "tmdb",
          label: "Chave TMDB",
          hint: "Chave da API v3 (32 caracteres). Com ela os pedidos contam na tua conta TMDB.",
          control: (
            <KeyForm
              label="Chave TMDB"
              value={String(prefs.tmdbKey ?? "")}
              pattern={/^[0-9a-f]{32}$/i}
              hint="A chave TMDB deve ter 32 caracteres hexadecimais."
              onSave={(tmdbKey) => save({ tmdbKey })}
            />
          ),
        },
      ],
    },
    {
      id: "conta",
      group: "Listas e conta",
      title: "Conta",
      icon: "👤",
      lead: "Perfil e segurança.",
      rows: [
        {
          id: "account",
          label: "Perfil, palavra-passe, dois factores e sessões",
          control: (
            <a className="st-link" href="/conta">
              Abrir
            </a>
          ),
        },
      ],
    },
    {
      id: "dados",
      group: "Listas e conta",
      title: "Dados",
      icon: "🗂",
      lead: "O que o Zeus guardou sobre o que vês. Nada disto apaga as tuas listas.",
      rows: [
        {
          id: "history",
          label: "Histórico de filmes e séries",
          hint: `${historyCount} títulos em ${lists.length} lista${lists.length === 1 ? "" : "s"}`,
          control: (
            <Clear
              label="histórico de filmes e séries"
              onClear={() =>
                changeTV((p) => ({
                  ...p,
                  progress: Object.fromEntries(
                    Object.entries((p.progress as object) ?? {}).filter(
                      ([k]) => !/^(movie|series):/.test(k),
                    ),
                  ),
                }))
              }
            />
          ),
        },
        {
          id: "watched",
          label: "Canais vistos",
          hint: `${watched} canais · usados em Recentes e Mais vistos`,
          control: (
            <Clear
              label="canais vistos"
              onClear={() =>
                changeTV((p) => {
                  const { lastChannel: _last, ...rest } = p;
                  return { ...rest, watched: {} };
                })
              }
            />
          ),
        },
        {
          id: "favorites",
          label: "Favoritos",
          hint: `${favorites} canais, filmes e séries`,
          control: (
            <Clear
              label="favoritos"
              onClear={() =>
                changeTV((p) => ({
                  ...p,
                  favorites: { live: [], movie: [], series: [] },
                }))
              }
            />
          ),
        },
        {
          id: "device",
          label: "Escolhas de faixas e legendas neste dispositivo",
          hint: "Áudio, legenda, atraso e legendas online por título.",
          control: (
            <Clear
              label="escolhas de faixas e legendas"
              onClear={() => {
                for (const key of Object.keys(localStorage))
                  if (key.startsWith("zeus.player."))
                    localStorage.removeItem(key);
              }}
            />
          ),
        },
        ...(window.zeusApp
          ? [
              {
                id: "cache",
                label: "Cache da app",
                hint:
                  cacheSize !== undefined
                    ? `${Math.round(cacheSize / 1024 ** 2)} MB`
                    : "App para Mac",
                control: (
                  <Clear
                    label="cache da app"
                    onClear={() =>
                      window.zeusApp!.clearCache().then(() => setCacheSize(0))
                    }
                  />
                ),
              },
            ]
          : []),
      ],
    },
    {
      id: "sobre",
      group: "Listas e conta",
      title: "Sobre",
      icon: "?",
      lead: "Esta instalação do Zeus.",
      rows: [
        {
          id: "version",
          label: `Zeus ${__APP_VERSION__}`,
          hint: `${window.zeusApp ? "App para Mac" : "Web"} · Motor ${
            motor === null ? "a verificar" : motor ? "ligado" : "desligado"
          }`,
          control: null,
        },
      ],
    },
  ];

  const term = plain(query.trim());
  const results = useMemo(
    () =>
      term
        ? sections
            .map((s) => ({
              ...s,
              rows: s.rows.filter((r) =>
                plain(`${s.title} ${r.label} ${r.hint ?? ""}`).includes(term),
              ),
            }))
            .filter((s) => s.rows.length)
        : [],
    // Rows hold live controls; the search only depends on the words.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [term, member.state],
  );
  const current = sections.find((s) => s.id === active) ?? sections[0];
  const open = (id: string) => {
    setActive(id);
    setQuery("");
    history.replaceState(null, "", `#${id}`);
  };
  const groups = [...new Set(sections.map((s) => s.group))];
  const card = (s: Section, title = s.title) => (
    <section className="st-card" key={s.id} aria-label={title}>
      {term && <h3>{title}</h3>}
      {s.rows.map((r) => (
        <div className="st-row" key={r.id} id={`definicao-${r.id}`}>
          <div>
            <b>{r.label}</b>
            {r.hint && <small>{r.hint}</small>}
          </div>
          {r.control}
        </div>
      ))}
    </section>
  );
  return (
    <Page className="settings-page">
      <div className="st-layout">
        <aside className="st-side" aria-label="Secções das definições">
          <input
            type="search"
            aria-label="Procurar nas definições"
            placeholder="⌕ Procurar nas definições"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {groups.map((g) => (
            <nav key={g} aria-label={g}>
              <span className="st-group">{g}</span>
              {sections
                .filter((s) => s.group === g)
                .map((s) => (
                  <button
                    key={s.id}
                    aria-current={
                      !term && s.id === current.id ? "page" : undefined
                    }
                    onClick={() => open(s.id)}
                  >
                    <i aria-hidden="true">{s.icon}</i>
                    {s.title}
                  </button>
                ))}
            </nav>
          ))}
        </aside>
        {/* Nothing is saved until the member's settings are known, or it would overwrite them. */}
        <fieldset
          className="st-main"
          disabled={member.loading || !!member.error}
        >
          {term ? (
            <>
              <h1>Resultados para «{query.trim()}»</h1>
              <p className="st-lead">
                Pesquisa sem acentos em todas as secções.
              </p>
              {results.length ? (
                results.map((s) => card(s, `${s.group} › ${s.title}`))
              ) : (
                <p className="st-lead">Nenhuma definição encontrada.</p>
              )}
            </>
          ) : (
            <>
              <h1>{current.title}</h1>
              <p className="st-lead">{current.lead}</p>
              {card(current)}
            </>
          )}
          {member.error && (
            <p role="alert">Não foi possível guardar. Tenta de novo.</p>
          )}
          <p className="st-note">As mudanças guardam-se logo, na tua conta.</p>
        </fieldset>
      </div>
    </Page>
  );
}
