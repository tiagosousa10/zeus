import type { CSSProperties } from "react";

export interface SubtitleStyle {
  font: "sans" | "serif" | "mono";
  /** Percent of the player's default cue size. */
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  /** Outline width in pixels. */
  outline: number;
  /** 0 (none) to 3 (strong). */
  shadow: number;
  /** Background box opacity, percent. */
  background: number;
  /** Lift from the bottom, percent of the video height. */
  elevation: number;
}

export const SUBTITLE_PRESETS = {
  classic: {
    font: "sans",
    size: 100,
    bold: false,
    italic: false,
    color: "#ffffff",
    outline: 2,
    shadow: 2,
    background: 0,
    elevation: 0,
  },
  box: {
    font: "sans",
    size: 95,
    bold: false,
    italic: false,
    color: "#ffffff",
    outline: 0,
    shadow: 0,
    background: 75,
    elevation: 0,
  },
  large: {
    font: "sans",
    size: 140,
    bold: true,
    italic: false,
    color: "#ffffff",
    outline: 3,
    shadow: 2,
    background: 0,
    elevation: 2,
  },
  yellow: {
    font: "sans",
    size: 105,
    bold: true,
    italic: false,
    color: "#f5d36e",
    outline: 2,
    shadow: 2,
    background: 0,
    elevation: 0,
  },
  cinema: {
    font: "serif",
    size: 100,
    bold: false,
    italic: true,
    color: "#f2efe6",
    outline: 1,
    shadow: 3,
    background: 0,
    elevation: 6,
  },
} satisfies Record<string, SubtitleStyle>;
export type SubtitlePreset = keyof typeof SUBTITLE_PRESETS;
export const PRESET_NAMES: Record<SubtitlePreset, string> = {
  classic: "Clássico",
  box: "Caixa",
  large: "Grande",
  yellow: "Amarelo",
  cinema: "Cinema",
};
export const SUBTITLE_COLORS = [
  "#ffffff",
  "#f5d36e",
  "#7de3f0",
  "#9be37d",
  "#f2efe6",
];
export const LIMITS = {
  size: [50, 200, 10],
  outline: [0, 4, 1],
  shadow: [0, 3, 1],
  background: [0, 100, 25],
  elevation: [0, 30, 2],
} as const;

const FONTS = {
  sans: "system-ui, -apple-system, 'Segoe UI', sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  mono: "ui-monospace, Menlo, monospace",
};
const LEGACY_SIZE: Record<string, number> = {
  small: 80,
  medium: 100,
  large: 130,
};

const clamp = (
  value: unknown,
  [min, max]: readonly number[],
  fallback: number,
) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;

/** The member's style; saved values outside the limits fall back safely. */
export function subtitleStyle(
  preferences: Record<string, unknown> = {},
): SubtitleStyle {
  // Older accounts saved size, colour and background separately.
  const base: SubtitleStyle = {
    ...SUBTITLE_PRESETS.classic,
    size: LEGACY_SIZE[String(preferences.subtitleSize)] ?? 100,
    ...(preferences.subtitleColor === "#ffe45c" ? { color: "#ffe45c" } : {}),
    ...(preferences.subtitleBackground === "caixa"
      ? { background: 80, outline: 0, shadow: 0 }
      : preferences.subtitleBackground === "nenhum"
        ? { outline: 0, shadow: 0 }
        : {}),
  };
  const saved = (preferences.subtitleStyle ?? {}) as Partial<SubtitleStyle>;
  return {
    font: saved.font && saved.font in FONTS ? saved.font : base.font,
    size: clamp(saved.size, LIMITS.size, base.size),
    bold: typeof saved.bold === "boolean" ? saved.bold : base.bold,
    italic: typeof saved.italic === "boolean" ? saved.italic : base.italic,
    color:
      typeof saved.color === "string" && /^#[0-9a-f]{6}$/i.test(saved.color)
        ? saved.color
        : base.color,
    outline: clamp(saved.outline, LIMITS.outline, base.outline),
    shadow: clamp(saved.shadow, LIMITS.shadow, base.shadow),
    background: clamp(saved.background, LIMITS.background, base.background),
    elevation: clamp(saved.elevation, LIMITS.elevation, base.elevation),
  };
}

export function matchingPreset(style: SubtitleStyle) {
  return (Object.keys(SUBTITLE_PRESETS) as SubtitlePreset[]).find(
    (name) => JSON.stringify(SUBTITLE_PRESETS[name]) === JSON.stringify(style),
  );
}

/** ::cue cannot stroke text, so the outline is drawn with text shadows. */
function textShadow(style: SubtitleStyle) {
  const parts: string[] = [];
  const o = style.outline;
  if (o > 0)
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ])
      parts.push(`${x * o}px ${y * o}px 0 #000`);
  if (style.shadow > 0)
    parts.push(
      `0 ${style.shadow}px ${style.shadow * 3}px rgb(0 0 0 / ${0.4 + style.shadow * 0.18})`,
    );
  return parts.join(", ") || "none";
}

export function subtitleVariables(style: SubtitleStyle): CSSProperties {
  return {
    "--subtitle-size": `${style.size}%`,
    "--subtitle-color": style.color,
    "--subtitle-bg": `rgb(0 0 0 / ${style.background}%)`,
    "--subtitle-shadow": textShadow(style),
    "--subtitle-font": FONTS[style.font],
    "--subtitle-weight": style.bold ? "700" : "400",
    "--subtitle-italic": style.italic ? "italic" : "normal",
    "--subtitle-elevation": `${style.elevation}%`,
  } as CSSProperties;
}
