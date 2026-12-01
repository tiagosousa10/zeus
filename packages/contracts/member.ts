export type PublicIPTVList = {
  id: string;
  name: string;
  type: "m3u" | "xtream";
  configured: {
    url: boolean;
    username: boolean;
    password: boolean;
    epgUrl: boolean;
  };
  /** Extra guide addresses without credentials or query string. */
  epgSources: string[];
  epgFillGaps: boolean;
};
export type IPTVListUpdate = Pick<PublicIPTVList, "id" | "name" | "type"> & {
  url?: string;
  username?: string;
  password?: string;
  epgUrl?: string;
  /** New URLs, or "#n" to keep the n-th stored source. */
  epgSources?: string[];
  epgFillGaps?: boolean;
  configured?: PublicIPTVList["configured"];
};
