import type {
  TVCategory,
  TVMovie,
  TVSeries,
  TitleVersion,
} from "../../../../../../packages/contracts/iptv.js";
import { detectCountry } from "./names.js";

type Title = TVMovie | TVSeries;
export interface ParsedTitle {
  key: string;
  title: string;
  year?: number;
  language?: string;
}

const LANGUAGES: Record<string, string> = {
  PT: "PT",
  POR: "PT",
  BR: "BR",
  PTBR: "BR",
  EN: "EN",
  ENG: "EN",
  UK: "EN",
  US: "EN",
  ES: "ES",
  ESP: "ES",
  SPA: "ES",
  LAT: "ES",
  FR: "FR",
  FRA: "FR",
  VF: "FR",
  IT: "IT",
  ITA: "IT",
  DE: "DE",
  GER: "DE",
  NL: "NL",
  PL: "PL",
  TR: "TR",
  RO: "RO",
  AR: "AR",
};
const COUNTRY_LANGUAGE: Record<string, string> = {
  PT: "PT",
  BR: "BR",
  ES: "ES",
  FR: "FR",
  BE: "FR",
  NL: "NL",
  GB: "EN",
  US: "EN",
  CA: "EN",
  IT: "IT",
  DE: "DE",
  PL: "PL",
  RO: "RO",
  TR: "TR",
};
const language = (code: string) =>
  LANGUAGES[code.toUpperCase().replace(/[^A-Z]/g, "")];

// "PT | Título", "|EN| Title", "[PT] Título", "PT: Título", "ES - Título".
const PREFIX =
  /^\s*(?:\|\s*([A-Za-z-]{2,5})\s*\||[[(]([A-Za-z-]{2,5})[\])]|([A-Z]{2,4}(?:-[A-Z]{2})?)\s*(?:[|:]|\s[-–—]\s))\s*/;
const SUFFIX = /\s*[[(]([A-Za-z-]{2,5})[\])]\s*$/;
const YEAR = /\s*(?:[[(]((?:19|20)\d{2})[\])]|[-–]?\s((?:19|20)\d{2}))\s*$/;
const QUALITY =
  /(?<![\p{L}\p{N}])(?:4k|uhd|fhd|hd|sd|hevc|h\.?265|x265|2160p|1080p|720p|multi(?:sub|audio)?|dual|legendado|leg|dublado|dub|vost(?:fr)?)(?![\p{L}\p{N}])/giu;

export function parseTitle(name: string): ParsedTitle {
  let rest = name.trim();
  let lang: string | undefined;
  const prefix = rest.match(PREFIX);
  if (prefix) {
    const found = language(prefix[1] ?? prefix[2] ?? prefix[3]);
    if (found) {
      lang = found;
      rest = rest.slice(prefix[0].length);
    }
  }
  let year: number | undefined;
  for (let i = 0; i < 3; i++) {
    const suffix = rest.match(SUFFIX);
    if (suffix && language(suffix[1])) {
      lang ??= language(suffix[1]);
      rest = rest.slice(0, suffix.index);
      continue;
    }
    const y = rest.match(YEAR);
    // A bare number is only a year when something else names the title
    // and it is not in the future ("Blade Runner 2049").
    if (
      y &&
      y.index! > 0 &&
      Number(y[1] ?? y[2]) <= new Date().getFullYear() + 1
    ) {
      year ??= Number(y[1] ?? y[2]);
      rest = rest.slice(0, y.index);
      continue;
    }
    const cleaned = rest
      .replace(QUALITY, " ")
      .replace(/[[(]\s*[\])]/g, " ")
      .replace(/[\s|:\-–—]+$/u, "")
      .trim();
    if (cleaned === rest) break;
    rest = cleaned;
  }
  const title = rest.replace(/\s+/g, " ").trim() || name.trim();
  return { key: titleKey(title), title, year, language: lang };
}

export function titleKey(title: string): string {
  return title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function categoryLanguage(name: string): string | undefined {
  const tagged = name.match(PREFIX) ?? name.match(SUFFIX);
  const code = tagged?.slice(1).find(Boolean);
  const direct = code ? language(code) : undefined;
  if (direct) return direct;
  const country = detectCountry(name);
  return country ? COUNTRY_LANGUAGE[country] : undefined;
}

// Catalog items live as long as their cached catalog, so parsing each once is enough.
const parsedItems = new WeakMap<Title, ParsedTitle>();
export function parsedTitle(item: Title): ParsedTitle {
  let parsed = parsedItems.get(item);
  if (!parsed) {
    parsed = parseTitle(item.name);
    parsedItems.set(item, parsed);
  }
  return parsed;
}

export function languageOf(
  item: Title,
  categories: Map<string, string>,
): string | undefined {
  return (
    parsedTitle(item).language ??
    categoryLanguage(categories.get(item.categoryId) ?? "")
  );
}

export interface TitleIndex {
  byKey: Map<string, Title[]>;
  parsed: Map<string, ParsedTitle>;
}

/** Groups the visible titles by their cleaned name. */
export function titleIndex(items: Title[]): TitleIndex {
  const byKey = new Map<string, Title[]>();
  const parsed = new Map<string, ParsedTitle>();
  for (const item of items) {
    const p = parsedTitle(item);
    parsed.set(item.id, p);
    const group = byKey.get(p.key);
    if (group) group.push(item);
    else byKey.set(p.key, [item]);
  }
  return { byKey, parsed };
}

const sameYear = (a?: number, b?: number) => !a || !b || a === b;

/** Visible titles named like `target`, the preferred language first. */
export function versionsOf(
  target: Title,
  visible: Title[],
  categories: TVCategory[],
  preferred?: string,
): TitleVersion[] {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const { byKey, parsed } = titleIndex(visible);
  const self = parsedTitle(target);
  const year = self.year ?? target.year;
  const versions = (byKey.get(self.key) ?? [target]).filter((item) =>
    sameYear(year, parsed.get(item.id)?.year ?? item.year),
  );
  if (!versions.some((v) => v.id === target.id)) versions.unshift(target);
  return versions
    .map((item) => ({
      id: item.id,
      name: item.name,
      category: names.get(item.categoryId) ?? "",
      language: languageOf(item, names),
      year: item.year ?? parsed.get(item.id)?.year,
      rating: item.rating,
      poster: item.poster,
    }))
    .sort(
      (a, b) =>
        Number(b.language === preferred) - Number(a.language === preferred) ||
        (a.language ?? "~").localeCompare(b.language ?? "~") ||
        a.category.localeCompare(b.category, "pt-PT"),
    );
}

/** Finds the list's best copy of a TMDB title by name and year. */
export function findInList(
  index: TitleIndex,
  names: (string | undefined)[],
  year: number | undefined,
  preferred?: string,
  languageOfItem?: (item: Title) => string | undefined,
): Title | undefined {
  for (const name of names) {
    if (!name) continue;
    const group = index.byKey.get(titleKey(name));
    if (!group) continue;
    const matching = group.filter((item) =>
      sameYear(year, index.parsed.get(item.id)?.year ?? item.year),
    );
    if (!matching.length) continue;
    return (
      (preferred &&
        matching.find((item) => languageOfItem?.(item) === preferred)) ||
      matching[0]
    );
  }
  return undefined;
}
