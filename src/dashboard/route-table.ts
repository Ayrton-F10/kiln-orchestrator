import type { Route } from "./route-types.js";
import { systemRoutes } from "./route-table-system.js";
import { workRoutes } from "./route-table-work.js";

export const routes: readonly Route[] = [...systemRoutes, ...workRoutes];
