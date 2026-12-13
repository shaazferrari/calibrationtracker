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
  service = new BlobsServer({
    directory: dir,
    token: "local-test",
    logger: () => {},
  });
  // The filesystem emulator checks ETags before asynchronous writes. Serialize its
  // PUT handlers to match Netlify's documented atomic conditional-write contract.
  const put = service.put.bind(service);
  let pendingPut = Promise.resolve();
  service.put = (request) => {
    const response = pendingPut.then(() => put(request));
    pendingPut = response.catch(() => {});
    return response;
  };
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
    handleRequest(new Request(origin + path, options), {
      getUser: async () => user,
      openStore,
    });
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
        useStatus: "inUse",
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
    new URLSearchParams({
      item: action.itemId,
      certificate: action.certificateId,
      part: "0",
    });
  const pdf = await c.call(viewer, path);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), data);
  assert.match(pdf.headers.get("cache-control"), /no-store/);
  assert.equal((await c.call(null)).status, 401);
  assert.equal((await c.call(null, path)).status, 401);
  assert.equal(
    (await c.call({ email: "unassigned@example.test", roles: [] }, path))
      .status,
    403,
  );
  assert.equal((await c.post(viewer, action)).status, 403);
  assert.equal(
    (
      await c.call(viewer, "/api/pdf-part", {
        method: "POST",
        headers: { origin },
        body: data,
      })
    ).status,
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
  action.fields.installedOn = "rf-02";
  const first = await (await c.post(admin, action)).json();
  assert.equal(first.item.installedOn, "RF-02");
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
    (
      await c.post(admin, {
        ...action,
        certificateId: randomUUID(),
        version: 1,
      })
    ).status,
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
    await c.post(admin, {
      ...next,
      action: "edit",
      version: 2,
      makeCurrent: true,
    })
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
  const saved = await c.post(admin, {
    ...action,
    parts: [action.parts[0], "d".repeat(64)],
  });
  assert.equal(saved.status, 400);
  assert.equal((await (await c.call(viewer)).json()).items.length, 0);
  assert.equal((await c.post(admin, action)).status, 200);
  const actual = [];
  for (const part of [0, 1]) {
    const r = await c.call(
      viewer,
      "/api/pdf-part?" +
        new URLSearchParams({
          item: action.itemId,
          certificate: action.certificateId,
          part,
        }),
    );
    actual.push(Buffer.from(await r.arrayBuffer()));
  }
  assert.deepEqual(Buffer.concat(actual), Buffer.concat([first, second]));
});
test("Invalid dates, area, duplicate serial or missing role cannot change a register", async () => {
  const c = client(),
    { action } = await c.setup({ serial: "ID-02" });
  assert.equal(
    (
      await c.post(admin, {
        ...action,
        dates: { done: "2027-12-01", due: "2026-12-01" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await c.post(admin, {
        ...action,
        fields: { ...action.fields, areas: ["Other"] },
      })
    ).status,
    400,
  );
  assert.equal((await c.post(admin, action)).status, 200);
  const second = await c.setup({ serial: "id-02" });
  assert.equal((await c.post(admin, second.action)).status, 409);
  assert.equal(
    (await c.post({ email: "unset@example.test", roles: [] }, action)).status,
    403,
  );
});

test("Legacy records retain PDFs, dates and assignments while use status is confirmed", async () => {
  const c = client(),
    { action, data: pdf } = await c.setup({ serial: "LEGACY-1" });
  await c.post(admin, action);
  const store = c.openStore();
  const saved = await store.get("register-v1", { type: "json" });
  delete saved.categories;
  delete saved.items[0].useStatus;
  await store.setJSON("register-v1", saved);
  const original = structuredClone(saved);
  const viewed = await (await c.call(viewer)).json();
  assert.equal(viewed.items[0].useStatus, "");
  assert.equal(viewed.categories.length, 5);
  assert.deepEqual(await store.get("register-v1", { type: "json" }), original);

  const edit = {
    ...action,
    action: "edit",
    version: 1,
    fields: { ...action.fields, useStatus: "notInUse" },
  };
  const changed = await (await c.post(admin, edit)).json();
  assert.equal(changed.item.useStatus, "notInUse");
  assert.deepEqual(changed.item.certificates, viewed.items[0].certificates);
  assert.deepEqual(changed.item.areas, original.items[0].areas);
  const path =
    "/api/pdf-part?" +
    new URLSearchParams({
      item: action.itemId,
      certificate: action.certificateId,
      part: 0,
    });
  assert.deepEqual(
    Buffer.from(await (await c.call(viewer, path)).arrayBuffer()),
    pdf,
  );
  const staleTab = { ...edit, version: 2, fields: { ...action.fields } };
  delete staleTab.fields.useStatus;
  assert.equal(
    (await (await c.post(admin, staleTab)).json()).item.useStatus,
    "notInUse",
  );
  assert.equal(
    (
      await c.post(admin, {
        ...edit,
        version: 3,
        fields: { ...edit.fields, useStatus: "unknown" },
      })
    ).status,
    400,
  );
});

test("Category rules enforce administrator access, assignments and compatible edits", async () => {
  const { newCategory } = await import("../src/category-rules.mjs");
  const c = client();
  const category = {
    ...newCategory("Facility pressure gauges"),
    kind: "facility",
    areaMode: "required",
    areas: ["New Fuel Farm"],
    installMode: "required",
    allowedIds: ["P-01", "P-02"],
    interval: { value: 6, unit: "months" },
    warningDays: 45,
  };
  const config = { action: "saveCategory", version: 0, category };
  assert.equal((await c.post(viewer, config)).status, 403);
  assert.equal((await c.post(null, config)).status, 401);
  assert.equal(
    (
      await c.post(admin, {
        ...config,
        category: { ...category, warningDays: -1 },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await c.post(admin, {
        ...config,
        category: { ...category, interval: { value: 0, unit: "months" } },
      })
    ).status,
    400,
  );
  assert.equal((await c.post(admin, config)).status, 200);
  assert.equal(
    (
      await c.post(admin, {
        ...config,
        category: { ...category, name: "FACILITY   PRESSURE GAUGES" },
      })
    ).status,
    409,
  );
  const { action } = await c.setup({
    category: category.name,
    placement: "installed",
    installedOn: "P-01",
  });
  assert.equal(
    (
      await c.post(admin, {
        ...action,
        fields: { ...action.fields, installedOn: "P-99" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await c.post(admin, {
        ...action,
        fields: { ...action.fields, areas: [] },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await c.post(admin, {
        ...action,
        fields: { ...action.fields, placement: "retention" },
      })
    ).status,
    400,
  );
  assert.equal((await c.post(admin, action)).status, 200);
  const update = {
    ...config,
    version: 1,
    category: { ...category, warningDays: 60, allowRetention: true },
  };
  assert.equal((await c.post(admin, update)).status, 200);
  assert.equal((await c.post(admin, update)).status, 409);
  for (const change of [
    { installMode: "none" },
    { areas: ["Old Fuel Farm"] },
    { allowedIds: ["P-02"] },
    { kind: "vehicle" },
  ]) {
    assert.equal(
      (
        await c.post(admin, {
          ...update,
          version: 2,
          category: { ...update.category, ...change },
        })
      ).status,
      409,
    );
  }
  const board = await (await c.call(viewer)).json();
  assert.equal(
    board.categories.find((r) => r.name === category.name).warningDays,
    60,
  );
  assert.equal(board.items[0].installedOn, "P-01");
  assert.equal(board.items[0].certificates[0].due, "2027-01-01");
});

test("Simultaneous category changes and record writes preserve both results", async () => {
  const { newCategory } = await import("../src/category-rules.mjs");
  const c = client(),
    { action } = await c.setup();
  const config = {
    action: "saveCategory",
    version: 0,
    category: newCategory("Portable thermometers"),
  };
  const results = await Promise.all([
    c.post(admin, config),
    c.post(admin, action),
  ]);
  for (const response of results)
    assert.equal(response.status, 200, await response.clone().text());
  const board = await (await c.call(viewer)).json();
  assert.equal(board.items.length, 1);
  assert.ok(board.categories.some((r) => r.name === config.category.name));
  const updated = {
    ...config,
    version: 1,
    category: { ...config.category, warningDays: 20 },
  };
  const raced = await Promise.all([
    c.post(admin, updated),
    c.post(admin, {
      ...updated,
      category: { ...updated.category, warningDays: 50 },
    }),
  ]);
  assert.deepEqual(raced.map((r) => r.status).sort(), [200, 409]);
});
test("Progress changes are visible to viewers without changing assignment, due dates or PDF data", async () => {
  const c = client(),
    { action, data } = await c.setup({
      category: SENSOR,
      name: "AFGUARD",
      placement: "installed",
      installedOn: "RF-02",
    });
  const first = (await (await c.post(admin, action)).json()).item;
  assert.deepEqual(first.progressHistory, []);
  const sent = {
    action: "progress",
    itemId: first.id,
    version: first.version,
    progress: {
      stage: "sent",
      sentOn: "2025-02-03",
      expectedReturn: "2025-03-04",
      updatedBy: "unauthorised value",
    },
    dates: { done: "", due: "" },
    makeCurrent: false,
    fields: { placement: "retention" },
  };
  assert.equal((await c.post(viewer, sent)).status, 403);
  assert.equal((await c.post(null, sent)).status, 401);
  const response = await c.post(admin, sent);
  assert.equal(response.status, 200);
  const revised = (await response.json()).item;
  assert.equal(revised.progressHistory[0].updatedBy, admin.recordCard);
  assert.equal(revised.progressHistory[0].sentOn, "2025-02-03");
  assert.equal(revised.progressHistory[0].expectedReturn, "2025-03-04");
  assert.equal((await c.post(admin, sent)).status, 409);
  const current = (await (await c.call(viewer)).json()).items[0];
  assert.equal(current.progressHistory[0].stage, "sent");
  assert.ok(!Object.hasOwn(current.progressHistory[0], "updatedBy"));
  for (const key of [
    "certificates",
    "currentId",
    "installedOn",
    "placement",
    "areas",
    "useStatus",
  ])
    assert.deepEqual(current[key], first[key]);
  const pdf = await c.call(
    viewer,
    "/api/pdf-part?" +
      new URLSearchParams({
        item: first.id,
        certificate: first.currentId,
        part: "0",
      }),
  );
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), data);
  const returned = (
    await (
      await c.post(admin, {
        ...sent,
        version: current.version,
        progress: { stage: "awaitingCertificate" },
        useStatus: "notInUse",
      })
    ).json()
  ).item;
  assert.equal(returned.useStatus, "notInUse");
  assert.deepEqual(
    returned.progressHistory.map((r) => r.stage),
    ["sent", "awaitingCertificate"],
  );
  assert.equal(returned.progressHistory.at(-1).expectedReturn, "");
  assert.equal(returned.progressHistory[0].expectedReturn, "2025-03-04");
});

test("Invalid dispatch dates, stage values and use status leave the original register untouched", async () => {
  const c = client(),
    { action } = await c.setup({ progress: { stage: "scheduled" } });
  const initial = (await (await c.post(admin, action)).json()).item;
  const change = { action: "progress", version: 1, itemId: initial.id };
  for (const progress of [
    null,
    { stage: "toString" },
    { stage: "expired" },
    { stage: ["sent"] },
    { stage: "sent", sentOn: "2024-04-31" },
    { stage: "sent", sentOn: "9999-12-31" },
    { stage: "sent", sentOn: "2025-12-03", expectedReturn: "2025-12-02" },
    { stage: "calibrated", sentOn: "2025-01-01" },
    { stage: "sent", expectedReturn: "2025-09-34" },
  ])
    assert.equal((await c.post(admin, { ...change, progress })).status, 400);
  for (const useStatus of [null, "", "other"])
    assert.equal(
      (
        await c.post(admin, {
          ...change,
          progress: { stage: "calibrated" },
          useStatus,
        })
      ).status,
      400,
    );
  assert.deepEqual((await (await c.call(admin)).json()).items[0], initial);
});

test("Progress history survives old edits and archived uploads until an administrator confirms a new stage", async () => {
  const c = client(),
    { action } = await c.setup({
      progress: { stage: "sent", sentOn: "2025-10-03" },
    });
  const first = (await (await c.post(admin, action)).json()).item;
  const oldEdit = {
    ...action,
    action: "edit",
    version: 1,
    fields: { ...action.fields },
  };
  delete oldEdit.fields.progress;
  const edited = (await (await c.post(admin, oldEdit)).json()).item;
  assert.deepEqual(edited.progressHistory, first.progressHistory);
  const { action: next } = await c.setup({ progress: { stage: "calibrated" } });
  const archive = {
    ...next,
    version: 2,
    itemId: first.id,
    makeCurrent: false,
    dates: { done: "2024-01-02", due: "2025-01-02" },
  };
  const old = (await (await c.post(admin, archive)).json()).item;
  assert.equal(old.currentId, first.currentId);
  assert.deepEqual(old.progressHistory, first.progressHistory);
  const oldDates = (
    await (
      await c.post(admin, { ...archive, action: "edit", version: 3 })
    ).json()
  ).item;
  assert.deepEqual(oldDates.progressHistory, first.progressHistory);
  const { action: renew } = await c.setup({
    progress: { stage: "calibrated" },
  });
  Object.assign(renew, {
    itemId: first.id,
    version: 4,
    dates: { done: "2026-02-02", due: "2027-02-02" },
  });
  const saved = (await (await c.post(admin, renew)).json()).item;
  assert.equal(saved.currentId, renew.certificateId);
  assert.deepEqual(
    saved.progressHistory.map((r) => r.stage),
    ["sent", "calibrated"],
  );
  const replay = (await (await c.post(admin, renew)).json()).item;
  assert.deepEqual(replay.progressHistory, saved.progressHistory);
  const repeat = (
    await (await c.post(admin, { ...renew, action: "edit", version: 5 })).json()
  ).item;
  assert.deepEqual(repeat.progressHistory, saved.progressHistory);
});

test("A progress update works on a legacy item without use status or a new certificate", async () => {
  const c = client(),
    { action } = await c.setup();
  const first = (await (await c.post(admin, action)).json()).item;
  const store = c.openStore(),
    raw = await store.get("register-v1", { type: "json" });
  delete raw.items[0].useStatus;
  delete raw.items[0].progressHistory;
  delete raw.categories;
  await store.setJSON("register-v1", raw);
  const unseen = (await (await c.call(viewer)).json()).items[0];
  assert.deepEqual(unseen.progressHistory, []);
  assert.deepEqual(await store.get("register-v1", { type: "json" }), raw);
  const update = {
    action: "progress",
    itemId: first.id,
    version: 1,
    progress: { stage: "sent" },
    useStatus: "",
  };
  const updated = (await (await c.post(admin, update)).json()).item;
  assert.equal(updated.progressHistory.at(-1).stage, "sent");
  assert.equal(updated.useStatus, "");
  assert.deepEqual(updated.certificates, first.certificates);
  assert.deepEqual(updated.areas, first.areas);
});
