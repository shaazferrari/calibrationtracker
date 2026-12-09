import { handleAccess } from "../../server/accounts.mjs";
import { accountStore, ownerConfig } from "../../server/netlify.mjs";
export const config = {
  path: "/api/login",
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
export default (request) => handleAccess(request, { store: accountStore(), env: ownerConfig() });
