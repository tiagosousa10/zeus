import { randomBytes } from "node:crypto";
import type { Account, Upstream } from "./account.js";

export interface PlaySession {
  token: string;
  userId: string;
  listId: string;
  /** Multi-screen cell; the main player has none. */
  screen?: number;
  upstream: Upstream;
  compatibility?: boolean;
  account: Account;
  signal: AbortSignal;
  ended: boolean;
  resources: Map<string, string>;
  playlists: Set<string>;
  // Provider credentials and hosts: no playlist the API returns may contain them.
  secrets: { credentials: string[]; hosts: string[] };
  onEnd: Set<() => void>;
}

const IDLE_MS = 2 * 3_600_000;
const ENDED_KEEP_MS = 10 * 60_000;
const MAX_RESOURCES = 2000;

interface Entry {
  session: PlaySession;
  controller: AbortController;
  lastSeen: number;
  endedAt?: number;
  nextResource: number;
  resourceIds: Map<string, string>;
}

const entries = new Map<string, Entry>();
let clock: () => number = Date.now;

export function setSessionClock(f: () => number): void {
  clock = f;
}

export function clearSessions(): void {
  for (const e of entries.values()) finish(e);
  entries.clear();
}

function finish(e: Entry): void {
  const s = e.session;
  if (s.ended) return;
  s.ended = true;
  e.endedAt = clock();
  e.controller.abort();
  const callbacks = [...s.onEnd];
  s.onEnd.clear();
  for (const cb of callbacks) {
    try {
      cb();
    } catch {}
  }
}

function sweep(): void {
  const now = clock();
  for (const [token, e] of entries) {
    if (!e.session.ended && now - e.lastSeen > IDLE_MS) finish(e);
    if (e.endedAt !== undefined && now - e.endedAt >= ENDED_KEEP_MS)
      entries.delete(token);
  }
}

export function createSession(
  userId: string,
  listId: string,
  upstream: Upstream,
  account: Account,
  secrets: PlaySession["secrets"] = { credentials: [], hosts: [] },
  screen?: number,
): PlaySession {
  sweep();
  // Each screen replaces only what it was playing.
  for (const e of entries.values()) {
    if (
      !e.session.ended &&
      e.session.userId === userId &&
      e.session.listId === listId &&
      e.session.screen === screen
    )
      finish(e);
  }
  const controller = new AbortController();
  const session: PlaySession = {
    token: randomBytes(32).toString("base64url"),
    userId,
    listId,
    ...(screen === undefined ? {} : { screen }),
    upstream,
    account,
    signal: controller.signal,
    ended: false,
    resources: new Map(),
    playlists: new Set(),
    secrets,
    onEnd: new Set(),
  };
  entries.set(session.token, {
    session,
    controller,
    lastSeen: clock(),
    nextResource: 0,
    resourceIds: new Map(),
  });
  return session;
}

/** Sessions a member has open on a list, other than the one a screen will replace. */
export function openSessions(
  userId: string,
  listId: string,
  replacing?: number,
): number {
  sweep();
  let count = 0;
  for (const e of entries.values()) {
    const s = e.session;
    if (
      !s.ended &&
      s.userId === userId &&
      s.listId === listId &&
      (replacing === undefined || s.screen !== replacing)
    )
      count++;
  }
  return count;
}

export function findSession(
  token: string,
  userId: string,
): PlaySession | undefined | "ended" {
  sweep();
  const e = entries.get(token);
  if (!e || e.session.userId !== userId) return undefined;
  if (e.session.ended) return "ended";
  e.lastSeen = clock();
  return e.session;
}

export function endSession(s: PlaySession): void {
  const e = entries.get(s.token);
  if (e) finish(e);
}

// A known URL keeps its id and moves to the newest end, so the cap evicts what is no longer used.
export function addResource(
  s: PlaySession,
  url: string,
  playlist = false,
): string {
  const e = entries.get(s.token);
  if (playlist) s.playlists.add(url);
  const known = e?.resourceIds.get(url);
  if (known !== undefined) {
    s.resources.delete(known);
    s.resources.set(known, url);
    return known;
  }
  const id = String(e ? e.nextResource++ : s.resources.size);
  s.resources.set(id, url);
  e?.resourceIds.set(url, id);
  if (s.resources.size > MAX_RESOURCES) {
    const [oldId, oldUrl] = s.resources.entries().next().value as [
      string,
      string,
    ];
    s.resources.delete(oldId);
    e?.resourceIds.delete(oldUrl);
    s.playlists.delete(oldUrl);
  }
  return id;
}
