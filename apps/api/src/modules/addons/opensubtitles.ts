import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../../lib/config.js";
import { DomainError } from "../../lib/domain-error.js";
import { safeFetch } from "../../lib/safe-fetch.js";
import { getState } from "../member/service.js";
import { decodeSubtitle, srtToVtt } from "./subtitle-service.js";

const API = "https://api.opensubtitles.com/api/v1";
const AGENT = "Zeus v1.2";
const TOKEN_TTL = 23 * 3600_000;
const cacheDir = join(config.dataDir, "subtitles");

export interface OnlineQuery {
  query: string;
  year?: number;
  season?: number;
  episode?: number;
  imdbId?: string;
  tmdbId?: string;
  languages: string[];
}
export interface OnlineSubtitle {
  fileId: number;
  language: string;
  release: string;
  fps?: number;
  downloads: number;
  hearingImpaired: boolean;
  trusted: boolean;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (url, init) => fetch(url, init);
const tokens = new Map<string, { token: string; expires: number }>();

/** Test seam for the OpenSubtitles API. */
export function setOpenSubtitlesFetch(f?: Fetcher): void {
  fetcher = f ?? ((url, init) => fetch(url, init));
  tokens.clear();
}

async function credentials(memberId: string) {
  const os = (await getState(memberId)).preferences?.openSubtitles as
    { key?: string; username?: string; password?: string } | undefined;
  const key = os?.key?.trim();
  if (!key || !/^[A-Za-z0-9]{16,64}$/.test(key))
    throw new DomainError("invalid", {
      error: "Indica a tua chave da API do OpenSubtitles na Conta.",
    });
  return { key, username: os?.username?.trim(), password: os?.password };
}

async function call<T>(
  key: string,
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const response = await fetcher(API + path, {
    method: init.method ?? "GET",
    headers: {
      "Api-Key": key,
      "User-Agent": AGENT,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 401 || response.status === 403)
    throw new DomainError("invalid", {
      error:
        "O OpenSubtitles recusou a chave ou o utilizador. Confirma-os na Conta.",
    });
  if (response.status === 406 || response.status === 429)
    throw new DomainError("busy", {
      error: "Chegaste ao limite de legendas por hoje no OpenSubtitles.",
    });
  if (!response.ok)
    throw new DomainError("upstream", {
      error: "O OpenSubtitles não respondeu. Tenta mais tarde.",
    });
  return (await response.json()) as T;
}

async function userToken(
  memberId: string,
  c: Awaited<ReturnType<typeof credentials>>,
) {
  if (!c.username || !c.password) return undefined;
  // A login is only good for the key and user it was made with.
  const id = `${memberId}:${c.key}:${c.username}`;
  const cached = tokens.get(id);
  if (cached && cached.expires > Date.now()) return cached.token;
  const login = await call<{ token?: string }>(c.key, "/login", {
    method: "POST",
    body: { username: c.username, password: c.password },
  });
  if (!login.token) return undefined;
  tokens.set(id, { token: login.token, expires: Date.now() + TOKEN_TTL });
  return login.token;
}

interface SearchResponse {
  data?: {
    attributes?: {
      language?: string;
      release?: string;
      fps?: number;
      download_count?: number;
      hearing_impaired?: boolean;
      from_trusted?: boolean;
      files?: { file_id?: number }[];
    };
  }[];
}

export async function searchOnline(
  memberId: string,
  q: OnlineQuery,
): Promise<OnlineSubtitle[]> {
  const c = await credentials(memberId);
  const params = new URLSearchParams();
  // OpenSubtitles asks for parameters in alphabetical order and lower case.
  const set: [string, string | undefined][] = [
    ["episode_number", q.episode?.toString()],
    ["imdb_id", q.imdbId?.replace(/^tt/, "")],
    ["languages", q.languages.join(",")],
    ["query", q.imdbId || q.tmdbId ? undefined : q.query.toLowerCase()],
    ["season_number", q.season?.toString()],
    ["tmdb_id", q.imdbId ? undefined : q.tmdbId],
    ["year", q.imdbId || q.tmdbId ? undefined : q.year?.toString()],
  ];
  for (const [name, value] of set) if (value) params.set(name, value);
  const result = await call<SearchResponse>(c.key, `/subtitles?${params}`);
  return (result.data ?? []).flatMap((d) => {
    const a = d.attributes;
    const fileId = a?.files?.[0]?.file_id;
    if (!a || !fileId) return [];
    return [
      {
        fileId,
        language: a.language ?? "",
        release: a.release ?? "",
        ...(a.fps ? { fps: a.fps } : {}),
        downloads: a.download_count ?? 0,
        hearingImpaired: a.hearing_impaired === true,
        trusted: a.from_trusted === true,
      },
    ];
  });
}

/** A file once downloaded is kept on disk, so reopening a title costs no quota. */
export async function onlineFile(
  memberId: string,
  fileId: number,
): Promise<{ vtt: string; remaining?: number }> {
  const path = join(cacheDir, `${fileId}.vtt`);
  const cached = await readFile(path, "utf8").catch(() => undefined);
  if (cached) return { vtt: cached };
  const c = await credentials(memberId);
  const token = await userToken(memberId, c);
  const download = await call<{ link?: string; remaining?: number }>(
    c.key,
    "/download",
    { method: "POST", body: { file_id: fileId }, token },
  ).catch((error) => {
    // An expired login is forgotten so the next attempt signs in again.
    for (const key of tokens.keys())
      if (key.startsWith(`${memberId}:`)) tokens.delete(key);
    throw error;
  });
  if (!download.link)
    throw new DomainError("upstream", {
      error: "O OpenSubtitles não devolveu esta legenda.",
    });
  const file = await safeFetch(download.link, {
    timeout: 15000,
    maxBytes: 3 * 1024 * 1024,
  }).catch(() => undefined);
  if (!file?.ok)
    throw new DomainError("upstream", {
      error: "Não foi possível obter esta legenda.",
    });
  const vtt = srtToVtt(decodeSubtitle(await file.arrayBuffer()));
  await mkdir(cacheDir, { recursive: true });
  await writeFile(path, vtt);
  return { vtt, remaining: download.remaining };
}
