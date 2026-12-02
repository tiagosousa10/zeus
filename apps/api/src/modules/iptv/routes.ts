import {
  listSections,
  refreshList,
  listSearchIndex,
  listCategory,
  detailFor,
  listHiddenItems,
} from "./controllers/catalog.js";
import {
  discover,
  extra,
  history,
  searchTitles,
  sources,
  versions,
} from "./controllers/vod.js";
import { Hono } from "hono";
import { requireMember } from "../auth/middleware.js";
import { epgRoutes } from "./epg-routes.js";
import { playRoutes } from "./play-routes.js";
export const iptvRoutes = new Hono();
iptvRoutes.use("*", requireMember);
iptvRoutes.route("/", playRoutes);
iptvRoutes.route("/", epgRoutes);
iptvRoutes.get("/lists/:listId", listSections);
iptvRoutes.post("/lists/:listId/refresh", refreshList);
iptvRoutes.get("/lists/:listId/search-index", listSearchIndex);
iptvRoutes.get("/lists/:listId/:section/categories/:categoryId", listCategory);
iptvRoutes.get("/lists/:listId/:section/hidden", listHiddenItems);
iptvRoutes.get("/lists/:listId/history", history);
iptvRoutes.get("/lists/:listId/:section/discover", discover);
iptvRoutes.get("/lists/:listId/:section/tmdb-search", searchTitles);
iptvRoutes.get("/lists/:listId/:section/:id/sources", sources);
for (const section of ["movie", "series"] as const) {
  iptvRoutes.get(`/lists/:listId/${section}/:id/versions`, versions(section));
  iptvRoutes.get(`/lists/:listId/${section}/:id/extra`, extra(section));
  iptvRoutes.get(`/lists/:listId/${section}/:id`, detailFor(section));
}
