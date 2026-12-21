import { loadThree } from "../../../shared/graphics/graphics";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMemberState, useSession } from "../../../shared/hooks/session";
import gsap from "gsap";
import { useMotorStatus } from "../../motor/hooks/motor-status";
import { AccountTools } from "../../shell/components/ModuleNav";
import { lastChannel, titlesInProgress } from "../models/resume";
import { poster, progressRatio, titleHref } from "../../cinema/models/media";
import "../styles/portal.css";
type PortalEffects = {
  setMood: (value: number) => void;
  setPalette: (palette: string) => void;
};
const MODULES = [
  { id: "cinema", name: "Cinema", description: "Filmes e séries" },
  { id: "tv", name: "TV", description: "Canais em directo" },
] as const;
export default function Portal() {
  const motor = useMotorStatus();
  const navigate = useNavigate();
  const { user } = useSession();
  const { state, save, loading, error: stateError } = useMemberState();
  const [hover, setHover] = useState("");
  const painting = useRef<HTMLDivElement>(null),
    bolts = useRef<HTMLCanvasElement>(null);
  const effects = useRef<PortalEffects | null>(null);
  const active = useRef("");
  active.current = hover;
  const ready = !loading && !stateError;
  const noLists = ready && state.iptv.length === 0;
  const watching = titlesInProgress(state.progress, 3);
  const channel = lastChannel(
    state,
    sessionStorage.getItem("zeus-tv-list") || "",
  );
  // "Saltar" leads to /portal, so only the front door sends new members back.
  useEffect(() => {
    if (ready && !state.onboardingDone && location.pathname === "/")
      void navigate({ to: "/onboarding", replace: true });
  }, [ready, state.onboardingDone, navigate]);
  useEffect(() => {
    document.title = "Zeus — O teu universo";
    let cancelled = false,
      destroy = () => {};
    Promise.all([loadThree(), import("../../../shared/graphics/fx.js")])
      .then(([THREE, fx]) => {
        if (cancelled || !painting.current || !bolts.current) return;
        Object.assign(window, { THREE, gsap });
        const art = fx.livingPainting(painting.current, "/art/img/zeus-5.webp");
        art.state.exposure = 1;
        const sky = fx.lightning(bolts.current, {
          palette: "neutral",
          every: [5500, 11000],
          first: [1600, 3200],
          onStrike: (point: {
            x: number;
            y: number;
            color: number[];
            pulses: number;
          }) => art.flash(point, point.color, point.pulses),
        });
        effects.current = {
          setMood: (value) => art.setMood(value),
          setPalette: (value) => sky.setPalette(value),
        };
        if (active.current) {
          art.setMood(active.current === "cinema" ? 1 : -1);
          sky.setPalette(active.current === "cinema" ? "warm" : "cool");
        }
        const entrance = gsap.context(() => {
          if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
            gsap.fromTo(
              ".wordmark, .hello, .resume, .slot",
              { opacity: 0, y: 18 },
              {
                opacity: 1,
                y: 0,
                duration: 1.2,
                stagger: 0.1,
                ease: "power3.out",
              },
            );
        }, painting.current.parentElement!);
        destroy = () => {
          entrance.revert();
          sky.destroy();
          art.destroy();
          effects.current = null;
        };
      })
      .catch(() => {
        /* The original image remains available without WebGL. */
      });
    return () => {
      cancelled = true;
      destroy();
    };
  }, []);
  useEffect(() => {
    effects.current?.setMood(hover === "cinema" ? 1 : hover === "tv" ? -1 : 0);
    effects.current?.setPalette(
      hover === "cinema" ? "warm" : hover === "tv" ? "cool" : "neutral",
    );
  }, [hover]);
  function enter(event: MouseEvent<HTMLAnchorElement>, module: string) {
    if (!ready) {
      event.preventDefault();
      return;
    }
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    const href = event.currentTarget.getAttribute("href")!;
    // Remembering the choice must never hold the member at the door.
    if (module !== state.preferences.lastModule)
      save({ preferences: { ...state.preferences, lastModule: module } }).catch(
        () => {},
      );
    void navigate({ href });
  }
  const hour = new Date().getHours();
  const greeting =
    hour >= 6 && hour < 13
      ? "Bom dia"
      : hour >= 13 && hour < 20
        ? "Boa tarde"
        : "Boa noite";
  const firstName = user?.name.trim().split(/\s+/)[0];
  const context = {
    cinema: watching.length
      ? `${watching.length} ${watching.length === 1 ? "título" : "títulos"} em curso`
      : "",
    tv: channel ? `Último canal em ${channel.listName}` : "",
  };
  return (
    <div
      className={`portal-screen ${matchMedia("(prefers-reduced-motion: reduce)").matches ? "rm" : ""} ${hover}`}
    >
      <div className="portal-painting" ref={painting} aria-hidden="true" />
      <div className="scrim" aria-hidden="true" />
      <canvas id="bolts" ref={bolts} aria-hidden="true" />
      <div className="ui">
        <header className="portal-top">
          <h1 className="wordmark" aria-label="Zeus">
            <span className="wm-text" aria-hidden="true">
              ZEUS
            </span>
            <span className="wm-glow" aria-hidden="true">
              ZEUS
            </span>
          </h1>
          <AccountTools page="portal" className="portal-tools" />
        </header>
        <div />
        <main className="choose" aria-labelledby="hello">
          <div className="hello">
            <h2 id="hello">
              {firstName ? `${greeting}, ${firstName}` : greeting}
            </h2>
            <p>Escolhe por onde queres começar.</p>
          </div>
          {ready && (channel || watching.length > 0) && (
            <section className="resume" aria-labelledby="resume-title">
              <h3 id="resume-title">Continuar</h3>
              <ul>
                {channel && (
                  <li>
                    <a className="resume-item" href="/tv#section=live&last=1">
                      <span className="resume-art is-tv" aria-hidden="true">
                        <TVIcon />
                      </span>
                      <span className="resume-text">
                        <b>Último canal</b>
                        <span>{channel.listName}</span>
                      </span>
                    </a>
                  </li>
                )}
                {watching.map((item) => (
                  <li key={`${item.id}:${item.season}:${item.episode}`}>
                    <a
                      className="resume-item"
                      href={`${titleHref(item)}${item.season ? `&s=${item.season}&e=${item.episode}` : ""}`}
                    >
                      <span className="resume-art" aria-hidden="true">
                        <img
                          src={poster(item)}
                          alt=""
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.hidden = true;
                          }}
                        />
                      </span>
                      <span className="resume-text">
                        <b>{item.name}</b>
                        <span>
                          {item.season
                            ? `T${item.season} · E${item.episode}`
                            : item.type === "series"
                              ? "Série"
                              : "Filme"}
                        </span>
                      </span>
                      <span
                        className="resume-bar"
                        role="progressbar"
                        aria-label="Visto"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(progressRatio(item) * 100)}
                      >
                        <i
                          style={{
                            transform: `scaleX(${progressRatio(item)})`,
                          }}
                        />
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <nav className="modules" aria-label="Módulos">
            {MODULES.map((module) => {
              const addList = module.id === "tv" && noLists;
              return (
                <div className="slot" key={module.id}>
                  <a
                    href={
                      !ready
                        ? undefined
                        : addList
                          ? "/tv#section=live&lists=1"
                          : `/${module.id}`
                    }
                    role="link"
                    tabIndex={0}
                    aria-disabled={!ready}
                    className={`card ${module.id === "tv" ? "cool" : "warm"}`}
                    onPointerEnter={() => setHover(module.id)}
                    onPointerLeave={(e) => {
                      setHover("");
                      e.currentTarget.classList.remove("tracking");
                      e.currentTarget.style.setProperty("--rx", "0deg");
                      e.currentTarget.style.setProperty("--ry", "0deg");
                    }}
                    onPointerMove={(e) => {
                      if (
                        matchMedia("(prefers-reduced-motion: reduce)").matches
                      )
                        return;
                      const r = e.currentTarget.getBoundingClientRect();
                      const x = (e.clientX - r.left) / r.width,
                        y = (e.clientY - r.top) / r.height;
                      e.currentTarget.classList.add("tracking");
                      e.currentTarget.style.setProperty(
                        "--rx",
                        `${(0.5 - y) * 8}deg`,
                      );
                      e.currentTarget.style.setProperty(
                        "--ry",
                        `${(x - 0.5) * 10}deg`,
                      );
                      e.currentTarget.style.setProperty("--gx", `${x * 100}%`);
                      e.currentTarget.style.setProperty("--gy", `${y * 100}%`);
                    }}
                    onFocus={() => setHover(module.id)}
                    onBlur={() => setHover("")}
                    onClick={(event) => enter(event, module.id)}
                  >
                    <span className="glare" />
                    <div className="card-top">
                      <svg
                        className="icon"
                        viewBox="0 0 32 32"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        {module.id === "tv" ? (
                          <TVShape />
                        ) : (
                          <>
                            <rect x="4" y="5" width="24" height="22" rx="4" />
                            <path d="M10 5v22M22 5v22M4 12h6M4 20h6M22 12h6M22 20h6" />
                          </>
                        )}
                      </svg>
                      {state.preferences.lastModule === module.id && (
                        <span className="badge">Último usado</span>
                      )}
                    </div>
                    {context[module.id] && !addList && (
                      <span className="card-context">{context[module.id]}</span>
                    )}
                    <h3>{addList ? "Adicionar Lista IPTV" : module.name}</h3>
                    <p>
                      {module.id === "tv" && !addList && (
                        <span className="live" aria-hidden="true" />
                      )}
                      {addList
                        ? "Liga a tua lista para veres os canais"
                        : module.description}
                    </p>
                  </a>
                </div>
              );
            })}
          </nav>
          {loading && (
            <p className="portal-save-status" role="status">
              A carregar as tuas escolhas… Os módulos abrem já a seguir.
            </p>
          )}
          {stateError && (
            <div className="portal-save-error" role="alert">
              <p>
                Não foi possível carregar as tuas escolhas, por isso os módulos
                estão em pausa.
              </p>
              <button type="button" onClick={() => location.reload()}>
                Tentar novamente
              </button>
            </div>
          )}
          {motor === false && (
            <p className="portal-motor-note">
              <a href="/estados">Motor desligado</a>. O Cinema precisa do Motor;
              a TV funciona sem ele.
            </p>
          )}
        </main>
      </div>
    </div>
  );
}
const TVShape = () => (
  <>
    <rect x="3" y="9" width="26" height="18" rx="4" />
    <path d="M11 3l5 6 5-6M12 31h8" />
  </>
);
const TVIcon = () => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <TVShape />
  </svg>
);
