import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemberState } from "../../../shared/hooks/session";
import type { MemberState } from "../../../shared/models/member";
import {
  defaultPrefs,
  prefsFor,
} from "../../../../../../packages/contracts/tv-preferences";
import { appSettings } from "../../../shared/models/settings";
import {
  createSerialUpdater,
  decodeView,
  encodeView,
  preferenceChanges,
} from "../models/helpers";
import { tvAPI, tvKeys } from "../services/data";
import type {
  IPTVList,
  IPTVListUpdate,
  TVListPrefs,
  PlaybackTarget,
  Section,
  TVView,
} from "../models/types";
function useTVState() {
  const member = useMemberState(),
    client = useQueryClient();
  const latest = useRef(member.state);
  latest.current = member.state;
  const saveRef = useRef(member.save);
  saveRef.current = member.save;
  const writer = useRef(
    createSerialUpdater<MemberState, MemberState<IPTVListUpdate>>(
      () => latest.current,
      async (next) => {
        const result = await saveRef.current({
          ...(next.tv !== latest.current.tv ? { tv: next.tv } : {}),
          ...(next.iptv !== latest.current.iptv ? { iptv: next.iptv } : {}),
        });
        latest.current = result;
        return result;
      },
    ),
  );
  const [chosen, setChosen] = useState(
      () => sessionStorage.getItem("zeus-tv-list") || "",
    ),
    [view, setView] = useState<TVView>(() => decodeView(location.hash)),
    [target, setTarget] = useState<PlaybackTarget | null>(null),
    [previewSlot, setPreviewSlot] = useState<HTMLElement | null>(null),
    [modal, setModal] = useState<"search" | "folders" | "lists" | null>(null),
    [error, setError] = useState(""),
    [searchInFolder, setSearchInFolder] = useState(false),
    [multiChannel, setMultiChannel] = useState<string>();
  const lists = member.state.iptv,
    list = lists.find((l) => l.id === chosen) || lists[0],
    listId = list?.id || "";
  const prefs = listId
    ? prefsFor({ tv: member.state.tv }, listId)
    : defaultPrefs();
  const folderVisibility = JSON.stringify([prefs.hidden, prefs.shownAdult]);
  const visibility = JSON.stringify([
    prefs.hidden,
    prefs.shownAdult,
    prefs.hiddenItems,
  ]);
  const hiddenItems = JSON.stringify(prefs.hiddenItems);
  const summaryQuery = useQuery({
    queryKey: tvKeys.summary(
      listId,
      JSON.stringify([
        prefs.hidden,
        prefs.shownAdult,
        prefs.pinned,
        prefs.order,
      ]),
    ),
    queryFn: ({ signal }) => tvAPI.summary(listId, signal),
    enabled: !!listId,
    retry: false,
  });
  // Browsing keeps playback alive so it can continue in the mini player.
  function navigate(next: TVView, replace = false) {
    setView(next);
    if (!replace) return history.pushState(null, "", encodeView(next));
    // Keeps one-off requests that the effects below have yet to read.
    const current = new URLSearchParams(location.hash.slice(1));
    const params = new URLSearchParams(encodeView(next).slice(1));
    for (const key of ["play", "name", "last", "lists"]) {
      const value = current.get(key);
      if (value !== null) params.set(key, value);
    }
    history.replaceState(null, "", "#" + params);
  }
  useEffect(() => {
    const listener = () => {
      setChosen(sessionStorage.getItem("zeus-tv-list") || "");
      setView(decodeView(location.hash));
    };
    addEventListener("hashchange", listener);
    addEventListener("popstate", listener);
    return () => {
      removeEventListener("hashchange", listener);
      removeEventListener("popstate", listener);
    };
  }, []);
  // Switching lists stops playback, unless the switch was asked to play something.
  const pendingPlay = useRef<PlaybackTarget | null>(null);
  useEffect(() => {
    setTarget(pendingPlay.current);
    setModal(null);
  }, [listId]);
  useEffect(() => {
    setTarget(pendingPlay.current);
  }, [folderVisibility]);
  useEffect(() => {
    pendingPlay.current = null;
  }, [listId]);
  // Hiding one channel only stops playback when it is the one playing.
  useEffect(() => {
    const hidden = JSON.parse(hiddenItems) as TVListPrefs["hiddenItems"];
    setTarget((current) =>
      current && hidden[current.section].includes(current.id) ? null : current,
    );
  }, [hiddenItems]);
  useEffect(() => {
    const sections = summaryQuery.data?.sections;
    if (sections && !sections[view.section]) {
      const section = (["live", "series", "movie"] as Section[]).find(
        (s) => sections[s],
      );
      if (section) setView({ section });
    }
  }, [summaryQuery.data, view.section]);
  // Opening the TV with no page in the address follows the member's choice.
  const opening = useRef(
    location.hash.replace(/^#/, "") === "" ? "pending" : "done",
  );
  useEffect(() => {
    if (member.loading || opening.current !== "pending") return;
    const start = appSettings(member.state.preferences).tvStart;
    opening.current = start === "last" ? "last" : "done";
    if (start === "guide") {
      const next = { section: "live" as const, guide: true };
      setView(next);
      history.replaceState(null, "", encodeView(next));
    }
  }, [member.loading, member.state.preferences]);
  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    // Waits for the lists, or the first list's arrival would close it again.
    if (params.get("lists") === "1" && !member.loading && listId) {
      setModal("lists");
      params.delete("lists");
      history.replaceState(null, "", "#" + params);
    }
    const wantsLast = params.get("last") === "1" || opening.current === "last";
    if (!wantsLast || !summaryQuery.data || member.loading) return;
    opening.current = "done";
    params.delete("last");
    history.replaceState(null, "", "#" + params);
    if (prefs.lastChannel)
      setTarget({ section: "live", id: prefs.lastChannel, inline: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryQuery.data, member.loading, view]);
  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const playId = params.get("play");
    if (!playId || !summaryQuery.data || member.loading) return;
    const categoryId = params.get("category") || undefined;
    setTarget({
      section: "live",
      id: playId,
      title: params.get("name") || undefined,
      categoryId,
    });
    params.delete("play");
    params.delete("name");
    history.replaceState(null, "", "#" + params);
  }, [summaryQuery.data, member.loading, view]);
  async function updatePrefs(fn: (p: TVListPrefs) => TVListPrefs) {
    const id = listId;
    setError("");
    try {
      let changes = { visibility: false, folders: false, favorites: false };
      await writer.current((s) => {
        const before = prefsFor({ tv: s.tv }, id),
          after = fn(before);
        changes = preferenceChanges(before, after);
        return { ...s, tv: { ...s.tv, [id]: after } };
      });
      if (changes.visibility) {
        client.removeQueries({ queryKey: tvKeys.list(id), type: "inactive" });
      } else if (changes.folders || changes.favorites)
        await client.invalidateQueries({
          queryKey: tvKeys.list(id),
          predicate: (q) =>
            changes.folders
              ? q.queryKey[2] === "summary"
              : ["live", "movie", "series"].includes(String(q.queryKey[2])),
        });
    } catch (e) {
      setError((e as Error).message);
      throw e;
    }
  }
  async function saveLists(fn: (lists: IPTVList[]) => IPTVListUpdate[]) {
    const changed: string[] = [];
    await writer.current((s) => {
      const next = fn(s.iptv);
      for (const old of s.iptv) {
        const updated = next.find((l) => l.id === old.id);
        if (!updated || JSON.stringify(old) !== JSON.stringify(updated))
          changed.push(old.id);
      }
      return { ...s, iptv: next };
    });
    for (const id of changed) {
      if (id === listId) setTarget(null);
      await client.cancelQueries({ queryKey: tvKeys.list(id) });
      client.removeQueries({ queryKey: tvKeys.list(id), type: "inactive" });
      await client.resetQueries({ queryKey: tvKeys.list(id), type: "active" });
      if (latest.current.iptv.some((l) => l.id === id)) await tvAPI.refresh(id);
    }
  }
  async function refresh(id = listId) {
    await tvAPI.refresh(id);
    await client.invalidateQueries({ queryKey: tvKeys.list(id) });
  }
  return {
    list,
    listId,
    lists,
    prefs,
    visibility,
    summary: summaryQuery.data,
    summaryQuery,
    view,
    navigate,
    section: view.section,
    categoryId: view.categoryId,
    setSection: (section: Section) => navigate({ section }),
    setCategory: (categoryId?: string, replace = false) =>
      navigate({ section: view.section, categoryId }, replace),
    setListId: (id: string, play?: PlaybackTarget) => {
      sessionStorage.setItem("zeus-tv-list", id);
      pendingPlay.current = play ? { ...play, inline: false } : null;
      setChosen(id);
      setTarget(pendingPlay.current);
      setModal(null);
      setView({ section: "live" });
    },
    target,
    play: (t: PlaybackTarget) => setTarget({ ...t, inline: false }),
    /** Plays inside the page's preview slot (Workspace and Guide). */
    preview: (t: PlaybackTarget) => setTarget({ ...t, inline: true }),
    previewSlot,
    setPreviewSlot,
    stop: () => setTarget(null),
    /** Opens the multi-screen view, the channel playing now on the first screen. */
    openMulti: (channelId?: string) => {
      setTarget(null);
      setMultiChannel(channelId);
      navigate({ section: "live", multi: true });
    },
    /** Channel the player handed to the multi-screen view, read once on opening. */
    multiChannel,
    clearMultiChannel: () => setMultiChannel(undefined),
    openDetail: (section: Section, id: string) =>
      navigate({ section, detailId: id }),
    modal,
    closeModal: () => setModal(null),
    searchInFolder,
    openSearch: (inFolder = false) => {
      setSearchInFolder(inFolder);
      setModal("search");
    },
    openFolders: () => setModal("folders"),
    openLists: () => setModal("lists"),
    updatePrefs,
    saveLists,
    refresh,
    error,
    loading: member.loading,
    stateError: member.error,
  };
}
type TVContextValue = ReturnType<typeof useTVState>;
const Context = createContext<TVContextValue | null>(null);
export function TVProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useTVState()}>{children}</Context.Provider>;
}
export function useTV() {
  const value = useContext(Context);
  if (!value) throw Error("useTV requer TVProvider");
  return value;
}
