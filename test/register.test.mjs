import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import { handleRequest } from "../server/register.mjs";
import { CATEGORIES, SENSOR, CHUNK } from "../src/model.mjs";
let service, url, dir;
const origin = "https://tracker.example",
  siteID = randomUUID();
const admin = { recordCard: "TEST-0001", roles: ["calibration-admin"] };
const viewer = { recordCard: "TEST-0002", roles: ["calibration-viewer"] };
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "cal-stores-"));
  service = new BlobsServer({ directory: dir, token: "local-test", logger: () => {} });
  const address = await service.start();
  url = "http://127.0.0.1:" + address.port;
});
after(async () => {
  await service?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
});
function client() {
  const name = "test-" + randomUUID();
  const openStore = () =>
    getStore({
      name,
      consistency: "strong",
      siteID,
      token: "local-test",
      edgeURL: url,
      uncachedEdgeURL: url,
    });
  const call = (user, path = "/api/register", options = {}) =>
    handleRequest(new Request(origin + path, options), { getUser: async () => user, openStore });
  const post = (user, data) =>
    call(user, "/api/register", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const upload = async (bytes) => {
    const res = await call(admin, "/api/pdf-part", {
      method: "POST",
      headers: { origin },
      body: bytes,
    });
    assert.equal(res.status, 200);
    return (await res.json()).hash;
  };
  async function setup(fields = {}) {
    const data = Buffer.from("%PDF-1.7\nFixture " + randomUUID() + "\n%%EOF");
    const key = await upload(data);
    const action = {
      action: "attach",
      itemId: randomUUID(),
      certificateId: randomUUID(),
      version: 0,
      fields: {
        category: CATEGORIES[0],
        name: "Density meter",
        serial: "",
        areas: ["New Fuel Farm"],
        placement: "",
        installedOn: "",
        ...fields,
      },
      dates: { done: "2026-01-01", due: "2027-01-01" },
      makeCurrent: true,
      fileName: "Meter.pdf",
      size: data.length,
      parts: [key],
    };
    return { data, action };
  }
  return { call, post, upload, setup, openStore };
}
test("A document saved by an administrator is visible and byte-identical to a different viewer", async () => {
  const c = client(),
    { action, data } = await c.setup();
  const saved = await c.post(admin, action);
  assert.equal(saved.status, 200, await saved.clone().text());
  const board = await (await c.call(viewer)).json();
  assert.equal(board.account.canEdit, false);
  assert.equal(board.items[0].currentId, action.certificateId);
  assert.equal(board.items[0].certificates[0].partCount, 1);
  assert.ok(!("parts" in board.items[0].certificates[0]));
  const path =
    "/api/pdf-part?" +
    new URLSearchParams({ item: action.itemId, certificate: action.certificateId, part: "0" });
  const pdf = await c.call(viewer, path);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), data);
  assert.match(pdf.headers.get("cache-control"), /no-store/);
  assert.equal((await c.call(null)).status, 401);
  assert.equal((await c.call(null, path)).status, 401);
  assert.equal((await c.call({ email: "unassigned@example.test", roles: [] }, path)).status, 403);
  assert.equal((await c.post(viewer, action)).status, 403);
  assert.equal(
    (await c.call(viewer, "/api/pdf-part", { method: "POST", headers: { origin }, body: data }))
      .status,
    403,
  );
});
test("Installed AFGUARD sensors require a refueller, can move into retention, and retain their certificate", async () => {
  const c = client(),
    { action } = await c.setup({
      category: SENSOR,
      name: "AFGUARD",
      placement: "installed",
      installedOn: "",
    });
  assert.equal((await c.post(admin, action)).status, 400);
  action.fields.installedOn = "rf-16";
  const first = await (await c.post(admin, action)).json();
  assert.equal(first.item.installedOn, "RF-16");
  const moved = {
    ...action,
    action: "edit",
    version: 1,
    fields: { ...action.fields, placement: "retention" },
  };
  const saved = await (await c.post(admin, moved)).json();
  assert.equal(saved.item.placement, "retention");
  assert.equal(saved.item.installedOn, "");
  assert.equal(saved.item.certificates.length, 1);
  assert.equal((await c.post(admin, moved)).status, 409);
});
test("Replaying an upload and appending a historical PDF preserve the current certificate", async () => {
  const c = client(),
    { action } = await c.setup();
  assert.equal((await c.post(admin, action)).status, 200);
  assert.equal((await c.post(admin, action)).status, 200);
  assert.equal(
    (await c.post(admin, { ...action, certificateId: randomUUID(), version: 1 })).status,
    409,
  );
  const { action: next } = await c.setup();
  Object.assign(next, {
    itemId: action.itemId,
    version: 1,
    makeCurrent: false,
    dates: { done: "2025-01-01", due: "" },
  });
  const result = await (await c.post(admin, next)).json();
  assert.equal(result.item.currentId, action.certificateId);
  assert.equal(result.item.certificates.length, 2);
  const promote = await (
    await c.post(admin, { ...next, action: "edit", version: 2, makeCurrent: true })
  ).json();
  assert.equal(promote.item.currentId, next.certificateId);
});
test("Part uploads preserve a multi-part PDF and reject a missing part before committing metadata", async () => {
  const c = client(),
    { action } = await c.setup();
  const first = Buffer.alloc(CHUNK, 32);
  first.write("%PDF-1.7");
  const second = Buffer.from("end\n%%EOF");
  action.parts = [await c.upload(first), await c.upload(second)];
  action.size = first.length + second.length;
  const saved = await c.post(admin, { ...action, parts: [action.parts[0], "d".repeat(64)] });
  assert.equal(saved.status, 400);
  assert.equal((await (await c.call(viewer)).json()).items.length, 0);
  assert.equal((await c.post(admin, action)).status, 200);
  const actual = [];
  for (const part of [0, 1]) {
    const r = await c.call(
      viewer,
      "/api/pdf-part?" +
        new URLSearchParams({ item: action.itemId, certificate: action.certificateId, part }),
    );
    actual.push(Buffer.from(await r.arrayBuffer()));
  }
  assert.deepEqual(Buffer.concat(actual), Buffer.concat([first, second]));
});
test("Invalid dates, area, duplicate serial or missing role cannot change a register", async () => {
  const c = client(),
    { action } = await c.setup({ serial: "ID-02" });
  assert.equal(
    (await c.post(admin, { ...action, dates: { done: "2027-12-01", due: "2026-12-01" } })).status,
    400,
  );
  assert.equal(
    (await c.post(admin, { ...action, fields: { ...action.fields, areas: ["Other"] } })).status,
    400,
  );
  assert.equal((await c.post(admin, action)).status, 200);
  const second = await c.setup({ serial: "id-02" });
  assert.equal((await c.post(admin, second.action)).status, 409);
  assert.equal((await c.post({ email: "unset@example.test", roles: [] }, action)).status, 403);
});
