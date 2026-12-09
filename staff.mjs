import { handleAccess } from "../../server/accounts.mjs";
import { accountStore, ownerConfig } from "../../server/netlify.mjs";
export const config = { path: ["/api/session", "/api/staff"] };
export default (request) => handleAccess(request, { store: accountStore(), env: ownerConfig() });
