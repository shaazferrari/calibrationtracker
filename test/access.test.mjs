import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import { handleAccess, authorizedUser } from "../server/accounts.mjs";
import { handleRequest } from "../server/register.mjs";
import { CATEGORIES } from "../src/model.mjs";

test("Owner and staff lifecycle, including first use, shared PDFs, suspension, reset and owner recovery", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "rc-tracker-"));
  const token = randomUUID(),
    service = new BlobsServer({ directory, token, logger: () => {} });
  const { port } = await service.start();
  t.after(async () => {
    await service.stop();
    await rm(directory, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + port,
    siteID = randomUUID();
  const store = (name) =>
    getStore({
      name,
      siteID,
      edgeURL: url,
      uncachedEdgeURL: url,
      consistency: "strong",
      token,
    });
  const accounts = store("accounts"),
    files = store("equipment");
  const pass = () => randomBytes(20).toString("base64url");
  const env = {
    TRACKER_OWNER_RC: "A-1000",
    TRACKER_OWNER_SETUP_PASSWORD: pass(),
  };
  const ownerPass = randomBytes(5).toString("hex"),
    staffPass = pass(),
    origin = "https://tracker.example";
  function call(path, cookie = "", data) {
    const headers = { cookie },
      options = { headers };
    if (data !== undefined) {
      headers.origin = origin;
      headers["content-type"] = "application/json";
      options.method = "POST";
      options.body = JSON.stringify(data);
    }
    return handleAccess(new Request(origin + path, options), {
      store: accounts,
      env,
    });
  }
  const login = (recordCard, password) =>
    call("/api/login", "", { recordCard, password });
  const jar = (r) => r.headers.get("set-cookie").split(";")[0];
  const register = async (cookie = "", path = "/api/register", opts = {}) => {
    const req = new Request(origin + path, {
      ...opts,
      headers: { cookie, ...opts.headers },
    });
    return handleRequest(req, {
      openStore: () => files,
      getUser: () => authorizedUser(req, accounts),
    });
  };
  const own = await login("a1000", env.TRACKER_OWNER_SETUP_PASSWORD);
  assert.equal(own.status, 200);
  assert.match(own.headers.get("set-cookie"), /HttpOnly/);
  assert.match(own.headers.get("set-cookie"), /Secure/);
  assert.equal((await own.json()).account.mustChange, true);
  const tempOwner = jar(own);
  assert.equal((await register(tempOwner)).status, 401);
  const tooShort = await call("/api/session", tempOwner, {
    action: "password",
    newPassword: ownerPass.slice(1),
  });
  assert.equal(tooShort.status, 400);
  const activated = await call("/api/session", tempOwner, {
    action: "password",
    newPassword: ownerPass,
  });
  assert.equal(activated.status, 200);
  let owner = jar(activated);
  assert.equal((await register(owner)).status, 200);
  assert.equal(
    (await login("A-1000", env.TRACKER_OWNER_SETUP_PASSWORD)).status,
    401,
  );
  assert.equal((await login("A-2000", staffPass)).status, 401);
  const made = await call("/api/staff", owner, {
    action: "create",
    recordCard: "A-2000",
    name: "Test viewer",
  });
  assert.equal(made.status, 201);
  const grant = await made.json();
  assert.ok(grant.temporaryPassword.length >= 15);
  const initial = await login("a2000", grant.temporaryPassword);
  assert.equal(initial.status, 200);
  const tmp = jar(initial);
  assert.equal((await register(tmp)).status, 401);
  const changed = await call("/api/session", tmp, {
    action: "password",
    newPassword: staffPass,
  });
  assert.equal(changed.status, 200);
  const member = jar(changed);
  assert.equal((await register(tmp)).status, 401);
  const view = await (await register(member)).json();
  assert.equal(view.account.canEdit, false);
  assert.equal(view.account.recordCard, "A-2000");
  assert.equal((await call("/api/staff", member)).status, 403);
  assert.equal(
    (
      await call("/api/staff", owner, {
        action: "create",
        recordCard: "a2000",
        name: "",
      })
    ).status,
    409,
  );
  const pdf = Buffer.from("%PDF-1.7\n test certificate\n%%EOF");
  const { hash } = await (
    await register(owner, "/api/pdf-part", {
      method: "POST",
      headers: { origin },
      body: pdf,
    })
  ).json();
  const record = {
    action: "attach",
    itemId: randomUUID(),
    certificateId: randomUUID(),
    version: 0,
    fields: {
      category: CATEGORIES[1],
      name: "Conductivity meter",
      useStatus: "inUse",
      serial: "T-01",
      areas: ["Into Plane", "Seaplane"],
      placement: "",
      installedOn: "",
    },
    dates: { done: "2026-01-01", due: "" },
    makeCurrent: true,
    parts: [hash],
    size: pdf.length,
    fileName: "Conductivity test.pdf",
  };
  const options = {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(record),
  };
  assert.equal((await register(owner, "/api/register", options)).status, 200);
  assert.equal((await register(member, "/api/register", options)).status, 403);
  const visible = await (await register(member)).json();
  assert.equal(visible.items[0].certificates[0].uploadedBy, "A-1000");
  const path =
    "/api/pdf-part?" +
    new URLSearchParams({
      item: record.itemId,
      certificate: record.certificateId,
      part: 0,
    });
  assert.deepEqual(
    Buffer.from(await (await register(member, path)).arrayBuffer()),
    pdf,
  );
  const freshList = await (await call("/api/staff", owner)).json();
  const u = freshList.staff.find((u) => u.recordCard === "A-2000");
  assert.ok(!("verifier" in u));
  assert.ok(!("temporaryPassword" in u));
  assert.ok(!("sessions" in u));
  const paused = await call("/api/staff", owner, {
    action: "suspend",
    recordCard: u.recordCard,
    revision: u.revision,
  });
  assert.equal(paused.status, 200);
  assert.equal((await register(member, path)).status, 401);
  assert.equal((await login("A-2000", staffPass)).status, 401);
  const resume = await call("/api/staff", owner, {
    action: "reactivate",
    recordCard: u.recordCard,
    revision: (await paused.json()).staff.revision,
  });
  assert.equal(resume.status, 200);
  const grant2 = await resume.json();
  assert.notEqual(grant2.temporaryPassword, grant.temporaryPassword);
  assert.equal((await login("A-2000", staffPass)).status, 401);
  const resetLogin = await login("A-2000", grant2.temporaryPassword);
  assert.equal(resetLogin.status, 200);
  const resetSession = jar(resetLogin);
  assert.equal((await register(resetSession)).status, 401);
  assert.equal(
    (await call("/api/session", resetSession, { action: "logout" })).status,
    200,
  );
  assert.equal(
    (await (await call("/api/session", resetSession)).json()).account,
    null,
  );
  env.TRACKER_OWNER_SETUP_PASSWORD = pass();
  const recovered = await login("A-1000", env.TRACKER_OWNER_SETUP_PASSWORD);
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).account.mustChange, true);
  assert.equal((await register(owner)).status, 401);
  assert.equal((await login("A-1000", ownerPass)).status, 401);
});
