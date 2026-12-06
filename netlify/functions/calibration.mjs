import { authorizedUser } from "../../server/accounts.mjs";
import { accountStore, registerStore } from "../../server/netlify.mjs";
import { handleRequest } from "../../server/register.mjs";
export const config = { path: ["/api/register", "/api/pdf-part"] };
export default (request) =>
  handleRequest(request, {
    getUser: () => authorizedUser(request, accountStore()),
    openStore: registerStore,
  });
