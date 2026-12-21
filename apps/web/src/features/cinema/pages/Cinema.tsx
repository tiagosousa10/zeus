import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import { Page } from "../../shell/components/Layout";
import { useMemberState } from "../../../shared/hooks/session";
import { catalog, catalogGenres } from "../services/catalog";
import {
  backdrop,
  genreName,
  poster,
  progressRatio,
  titleHref,
  type Media,
  type MediaType,
  type ProgressEntry,
} from "../models/media";
import "../styles/cinema.css";
import "../styles/cinema-reference.css";
import { rows as wireRows, ICON } from "../../../shared/graphics/fx.js";

const SCROLL_KEY = "zeus:cinema-scroll";
const GENRE_ROWS = 6;
// Previous home rows, used only when the catalogue does not list its genres.
const FALLBACK_GENRES = ["Action", "Comedy"];

export default function Cinema() {
  const { state, save, loading: stateLoading } = useMemberState();
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const curtain = useRef<HTMLDivElement>(null);
  const rowRoot = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const library = state.library as Media[];
  const progress = state.progress as Record<string, ProgressEntry>;
  const query = useQuery({
    queryKey: ["cinema"],
    queryFn: async ({ signal }) => {
      const [movies, series, movieGenres, seriesGenres] = await Promise.all([
        catalog("movie", {}, signal),
        catalog("series", {}, signal),
        catalogGenres("movie", signal).catch(() => []),
        catalogGenres("series", signal).catch(() => []),
      ]);
      const wanted: { type: MediaType; genre: string }[] = [
        ...(movieGenres.length ? movieGenres : FALLBACK_GENRES)
          .slice(0, GENRE_ROWS)
          .map((genre) => ({ type: "movie" as const, genre })),
        ...seriesGenres
          .slice(0, GENRE_ROWS)
          .map((genre) => ({ type: "series" as const, genre })),
      ];
      const genres = await Promise.all(
        wanted.map(async (row) => ({
          ...row,
          items: await catalog(row.type, { genre: row.genre }, signal).catch(
            () => [] as Media[],
          ),
        })),
      );
      return {
        movies,
        series,
        genres: genres.filter((row) => row.items.length),
      };
    },
    staleTime: 300000,
  });
  const hero = query.data?.movies[0];
  useEffect(() => {
    if (!hero?.id || !curtain.current) return;
    const context = gsap.context(() => {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        gsap.set(curtain.current, { autoAlpha: 0 });
        return;
      }
      gsap.to(curtain.current, {
        autoAlpha: 0,
        duration: 1,
        delay: 0.7,
        ease: "expo.out",
      });
    }, curtain);
    return () => context.revert();
  }, [hero?.id]);
  const watching = Object.entries(progress)
    .filter(
      ([, p]) => p.position > 0 && !p.completed && progressRatio(p) < 0.95,
    )
    .sort(([, a], [, b]) => b.updatedAt.localeCompare(a.updatedAt));
  const rows: {
    key: string;
    title: string;
    items: Media[];
    id?: string;
    more?: string;
  }[] = [
    { key: "lista", title: "A minha lista", items: library, id: "lista" },
    {
      key: "movies",
      title: "Filmes populares",
      items: query.data?.movies.slice(1) ?? [],
    },
    {
      key: "series",
      title: "Séries populares",
      items: query.data?.series ?? [],
    },
    ...(query.data?.genres ?? []).map((row) => ({
      key: `${row.type}:${row.genre}`,
      title: `${row.type === "movie" ? "Filmes" : "Séries"} · ${genreName(row.genre)}`,
      items: row.items,
      more: `/explorar?${new URLSearchParams({ type: row.type, genre: row.genre })}`,
    })),
  ];
  const previews = state.preferences.previews !== false;
  useEffect(() => {
    const root = rowRoot.current;
    if (!root) return;
    const controller = wireRows(root as unknown as Document, { previews });
    const action = (event: Event) => {
      const { action, card } = (
        event as CustomEvent<{ action: string; card: HTMLAnchorElement }>
      ).detail;
      if (action === "play") {
        location.href = card.href;
        return;
      }
      const item = [
        ...library,
        ...(query.data?.movies ?? []),
        ...(query.data?.series ?? []),
        ...(query.data?.genres.flatMap((row) => row.items) ?? []),
      ].find((m) => m.id === card.dataset.id);
      if (item)
        save({
          library: library.some((m) => m.id === item.id)
            ? library.filter((m) => m.id !== item.id)
            : [item, ...library],
        }).catch((e) => setNotice(e.message));
    };
    // The shared rows only open previews on hover; keyboard focus reuses that path,
    // once the focus scroll has settled (any scroll closes the preview).
    let focusTimer = 0;
    const focusIn = (event: FocusEvent) => {
      const card = (event.target as Element).closest?.(".z-card");
      clearTimeout(focusTimer);
      if (!previews || !card?.matches(":focus-visible")) return;
      focusTimer = window.setTimeout(() => {
        if (document.activeElement === card)
          card.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      }, 350);
    };
    const focusOut = (event: FocusEvent) => {
      (event.target as Element).closest?.(".z-card")?.dispatchEvent(
        new MouseEvent("mouseout", {
          bubbles: true,
          relatedTarget: event.relatedTarget as Element | null,
        }),
      );
    };
    root.addEventListener("z:action", action);
    root.addEventListener("focusin", focusIn);
    root.addEventListener("focusout", focusOut);
    return () => {
      clearTimeout(focusTimer);
      controller.hide(true);
      root.removeEventListener("z:action", action);
      root.removeEventListener("focusin", focusIn);
      root.removeEventListener("focusout", focusOut);
    };
  }, [query.data, library, watching.length, previews, save]);
  useEffect(() => {
    const remember = () => {
      try {
        sessionStorage.setItem(
          SCROLL_KEY,
          JSON.stringify({
            y: scrollY,
            rows: Object.fromEntries(
              [
                ...document.querySelectorAll<HTMLElement>(
                  ".cinema-page .z-row[data-key]",
                ),
              ].map((row) => [
                row.dataset.key,
                row.querySelector(".z-track")?.scrollLeft ?? 0,
              ]),
            ),
          }),
        );
      } catch {
        /* Without storage the page simply opens at the top. */
      }
    };
    addEventListener("pagehide", remember);
    return () => removeEventListener("pagehide", remember);
  }, []);
  useEffect(() => {
    if (restored.current || !query.data || stateLoading) return;
    restored.current = true;
    const navigation = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    let saved: { y: number; rows: Record<string, number> } | null;
    try {
      saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? "null");
      sessionStorage.removeItem(SCROLL_KEY);
    } catch {
      return;
    }
    if (navigation?.type !== "back_forward" || !saved) return;
    const { y, rows: positions } = saved;
    requestAnimationFrame(() => {
      for (const [key, left] of Object.entries(positions)) {
        const track = document.querySelector(
          `.cinema-page .z-row[data-key="${CSS.escape(key)}"] .z-track`,
        );
        if (track) track.scrollLeft = left;
      }
      scrollTo(0, y);
    });
  }, [query.data, stateLoading]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !(event.target as Element).closest?.(".cw-menu, .cw-more")
      )
        setMenu(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    document.querySelector<HTMLElement>(".cw-menu [role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);
  async function changeProgress(key: string, seen: boolean) {
    setMenu(null);
    const next = { ...progress };
    if (seen)
      next[key] = {
        ...next[key],
        completed: true,
        updatedAt: new Date().toISOString(),
      };
    else delete next[key];
    try {
      await save({ progress: next });
      setNotice(seen ? "Marcado como visto." : "Removido de Continuar a ver.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Não foi possível guardar.",
      );
    }
  }
  async function toggleHero() {
    if (!hero || stateLoading) return;
    try {
      const exists = library.some((item) => item.id === hero.id);
      await save({
        library: exists
          ? library.filter((item) => item.id !== hero.id)
          : [
              {
                id: hero.id,
                type: hero.type,
                name: hero.name,
                poster: hero.poster,
                background: hero.background,
              },
              ...library,
            ],
      });
      setNotice(exists ? "Removido da tua lista." : "Adicionado à tua lista.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Não foi possível guardar.",
      );
    }
  }
  return (
    <Page className="cinema-page">
      <section className="bb is-live">
        {hero && (
          <div className="z-art bb__art">
            <img src={backdrop(hero)} alt="" />
          </div>
        )}
        <div className="curtain" ref={curtain} aria-hidden="true">
          <div className="curtain__half">
            <img src="/art/img/zeus-cinema.webp" alt="" />
          </div>
        </div>
        <div className="bb__content">
          <h1 className="bb__title">
            {hero ? (
              <>
                <img
                  src={
                    hero.logo ||
                    `https://images.metahub.space/logo/medium/${hero.id}/img`
                  }
                  alt={hero.name}
                  onError={(e) => {
                    e.currentTarget.hidden = true;
                    (e.currentTarget.nextElementSibling as HTMLElement).hidden =
                      false;
                  }}
                />
                <span hidden>{hero.name}</span>
              </>
            ) : query.isPending ? (
              <span
                className="z-sk bb__sk-title"
                aria-label="A abrir o catálogo…"
              />
            ) : (
              "Histórias que atravessam o tempo."
            )}
          </h1>
          {hero && (
            <div className="z-meta">
              {hero.imdbRating && (
                <span className="z-pill">IMDb {hero.imdbRating}</span>
              )}
              <span>{hero.releaseInfo}</span>
              {hero.runtime && (
                <span>{`${Math.floor(parseInt(hero.runtime) / 60)} h ${parseInt(hero.runtime) % 60} min`}</span>
              )}
              {hero.genres?.slice(0, 2).map((genre) => (
                <span key={genre}>{genreName(genre)}</span>
              ))}
            </div>
          )}
          {query.isPending ? (
            <div className="bb__sk" aria-hidden="true">
              <span className="z-sk z-sk--line" />
              <span className="z-sk z-sk--line" />
            </div>
          ) : (
            <p className="bb__syn">
              {hero?.description ??
                "O teu lugar para descobrir filmes e séries."}
            </p>
          )}
          <div className="bb__actions">
            {hero && (
              <>
                <a
                  className="z-btn z-btn--primary"
                  href={`${titleHref(hero)}&play=1`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M7 4.9v14.2c0 .8.9 1.3 1.6.9l11-7.1a1 1 0 0 0 0-1.8l-11-7.1C7.9 3.6 7 4.1 7 4.9z" />
                  </svg>{" "}
                  Reproduzir
                </a>
                <a className="z-btn z-btn--secondary" href={titleHref(hero)}>
                  Mais informações
                </a>
                <button
                  className="z-icon-btn"
                  disabled={stateLoading}
                  aria-label="Adicionar ou remover da minha lista"
                  aria-pressed={library.some((item) => item.id === hero.id)}
                  onClick={toggleHero}
                >
                  <span
                    dangerouslySetInnerHTML={{
                      __html: library.some((item) => item.id === hero.id)
                        ? ICON.check
                        : ICON.plus,
                    }}
                  />
                </button>
              </>
            )}
          </div>
        </div>
      </section>
      <div className="z-rows" ref={rowRoot}>
        {query.isError && (
          <div className="cinema-message" role="alert">
            <p>{query.error.message}</p>
            <button className="z-btn" onClick={() => query.refetch()}>
              Tentar de novo
            </button>
          </div>
        )}
        {watching.length > 0 && (
          <section className="z-row is-in" data-key="continuar">
            <div className="rh">
              <h2 className="z-row__title">Continuar a ver</h2>
              <span className="rh__rule" />
            </div>
            <div className="z-row__body">
              <div className="z-track">
                {watching.map(([key, item]) => (
                  <div className="cw" key={key}>
                    <a
                      data-id={item.id}
                      data-title={item.name}
                      data-backdrop={backdrop(item)}
                      data-progress={progressRatio(item)}
                      className="z-card z-card--wide"
                      href={`${titleHref(item)}${item.season ? `&s=${item.season}&e=${item.episode}` : ""}`}
                    >
                      {/* Layers: a failed image is removed, revealing the poster, then the name. */}
                      <span className="z-card__art cw__art">
                        <span className="z-card__fallback">{item.name}</span>
                        <img src={poster(item)} alt="" loading="lazy" />
                        <img src={backdrop(item)} alt="" loading="lazy" />
                        <span className="z-progress">
                          <i
                            style={{
                              transform: `scaleX(${progressRatio(item)})`,
                            }}
                          />
                        </span>
                      </span>
                      <span className="z-card__cap">
                        {item.name}
                        {item.season && (
                          <small>
                            T{item.season} · E{item.episode}
                          </small>
                        )}
                      </span>
                    </a>
                    <button
                      className="z-icon-btn cw-more"
                      aria-label={`Mais opções para ${item.name}`}
                      aria-haspopup="menu"
                      aria-expanded={menu === key}
                      onClick={() => setMenu(menu === key ? null : key)}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <circle cx="5" cy="12" r="2" />
                        <circle cx="12" cy="12" r="2" />
                        <circle cx="19" cy="12" r="2" />
                      </svg>
                    </button>
                    {menu === key && (
                      <div className="z-menu cw-menu" role="menu">
                        <button
                          className="z-menu__item"
                          role="menuitem"
                          onClick={() => void changeProgress(key, true)}
                        >
                          Marcar como visto
                        </button>
                        <button
                          className="z-menu__item"
                          role="menuitem"
                          onClick={() => void changeProgress(key, false)}
                        >
                          Remover
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
        {rows.map((row) => (
          <section
            className="z-row is-in"
            key={row.key}
            id={row.id}
            data-key={row.key}
            data-wired={!row.items.length ? "" : undefined}
          >
            <div className="rh">
              <h2 className="z-row__title">{row.title}</h2>
              <span className="rh__rule" />
              {row.more && (
                <a className="rh__more" href={row.more}>
                  Ver tudo
                </a>
              )}
            </div>
            {row.items.length ? (
              <div className="z-row__body">
                <div className="z-track">
                  {row.items.map((item) => (
                    <a
                      className="z-card z-card--poster"
                      key={item.id}
                      data-id={item.id}
                      data-title={item.name}
                      data-meta={[item.imdbRating, item.releaseInfo]
                        .filter(Boolean)
                        .join("|")}
                      data-backdrop={backdrop(item)}
                      data-in-list={library.some((m) => m.id === item.id)}
                      href={titleHref(item)}
                    >
                      <span className="z-card__art">
                        <img
                          src={poster(item)}
                          alt={item.name}
                          loading="lazy"
                          onError={(event) => {
                            event.currentTarget.style.opacity = "0";
                          }}
                        />
                        <span className="z-card__fallback">{item.name}</span>
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            ) : row.id !== "lista" && query.isPending ? (
              <div className="z-row__body" aria-hidden="true">
                <div className="z-track row-sk">
                  {Array.from({ length: 8 }, (_, index) => (
                    <span className="z-card z-card--poster" key={index}>
                      <span className="z-sk z-card__art" />
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="row-empty">
                {row.id === "lista"
                  ? "Guarda um título para o encontrares aqui."
                  : query.isError
                    ? "Indisponível de momento."
                    : "Não há títulos disponíveis neste catálogo."}
              </p>
            )}
          </section>
        ))}
      </div>
      <p className="cinema-status" role="status">
        {notice}
      </p>
      <footer className="cine-foot">
        <img
          className="cine-signature"
          src="/art/img/tiago-sousa.webp"
          alt="Tiago Sousa"
          width="384"
          height="384"
          loading="lazy"
          decoding="async"
        />
      </footer>
    </Page>
  );
}
