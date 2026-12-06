import { createHash } from "node:crypto";
import { AREAS, CATEGORIES, CHUNK, MAX_FILE, SENSOR, usesAreas, validDate } from "../src/model.mjs";

const ROLES = { editor: "calibration-admin", viewer: "calibration-viewer" };
const RECORDS = "register-v1";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
import { PRIVATE, Problem, requireValue, json, readJson, sameOrigin, failure } from "./http.mjs";
function field(value, limit, label, required = false) {
  requireValue(typeof value === "string", "Check the " + label + " field.");
  const text = value.trim();
  requireValue(
    (!required || text.length > 0) && text.length <= limit && !/[\u0000-\u001f\u007f]/.test(text),
    "Check the " + label + " field.",
  );
  return text;
}
function itemFields(v) {
  requireValue(v && CATEGORIES.includes(v.category), "Choose an equipment category.");
  const name = field(v.name, 120, "item name", true),
    serial = field(v.serial, 80, "serial or asset ID");
  const areas = usesAreas(v.category) ? v.areas : [];
  requireValue(
    Array.isArray(areas) && areas.every((a) => AREAS.includes(a)),
    "Choose a listed area of use.",
  );
  const isSensor = v.category === SENSOR;
  requireValue(
    !isSensor || ["installed", "retention"].includes(v.placement),
    "Choose Installed or In retention for this sensor.",
  );
  const installedOn =
    isSensor && v.placement === "installed"
      ? field(v.installedOn, 80, "refueller ID", true).toUpperCase()
      : "";
  return {
    category: v.category,
    name,
    serial,
    areas: AREAS.filter((a) => areas.includes(a)),
    placement: isSensor ? v.placement : "",
    installedOn,
  };
}
function dates(v) {
  requireValue(
    v && [v.done, v.due].every((d) => d === "" || validDate(d)),
    "Enter a valid calibration date.",
  );
  requireValue(
    !v.done || !v.due || v.done <= v.due,
    "The due date must be on or after the done date.",
  );
  return { done: v.done, due: v.due };
}
function expose(item) {
  return {
    ...item,
    certificates: item.certificates.map(({ parts, ...c }) => ({ ...c, partCount: parts.length })),
  };
}
async function snapshot(store) {
  const entry = await store.getWithMetadata(RECORDS, { type: "json", consistency: "strong" });
  return entry
    ? { data: entry.data, etag: entry.etag }
    : { data: { items: [], updatedAt: null }, etag: null };
}
async function getParts(store, keys) {
  requireValue(
    Array.isArray(keys) &&
      keys.length >= 1 &&
      keys.length <= Math.ceil(MAX_FILE / CHUNK) &&
      keys.every((k) => typeof k === "string" && HASH.test(k)),
    "The PDF upload is incomplete.",
  );
  const info = await Promise.all(
    keys.map((k) => store.getMetadata("part/" + k, { consistency: "strong" })),
  );
  requireValue(
    info.every((x) => x?.metadata?.size > 0),
    "A PDF part is missing. Select the file and try again.",
  );
  const parts = info.map((i) => i.metadata);
  requireValue(parts[0].pdfStart === true, "This file does not have a PDF header.");
  requireValue(
    parts.slice(0, -1).every((x) => x.size === CHUNK),
    "The PDF parts are incomplete.",
  );
  return parts.reduce((n, p) => n + p.size, 0);
}
function validateUniqueTag(data, id, fields) {
  if (!fields.serial) return;
  const other = data.items.find(
    (i) =>
      i.id !== id &&
      i.category === fields.category &&
      i.serial.toLowerCase() === fields.serial.toLowerCase(),
  );
  requireValue(
    !other,
    "This category already contains that serial or asset ID. Choose the existing item to add a certificate.",
    409,
  );
}
async function change(store, input, user) {
  requireValue(input && ["attach", "edit"].includes(input.action), "Choose a valid action.");
  requireValue(
    UUID.test(input.itemId) && UUID.test(input.certificateId),
    "Invalid record reference.",
  );
  requireValue(
    Number.isSafeInteger(input.version) &&
      input.version >= 0 &&
      typeof input.makeCurrent === "boolean",
    "Refresh the register before saving.",
  );
  const fields = itemFields(input.fields),
    calibration = dates(input.dates),
    now = new Date().toISOString();
  let file = null;
  if (input.action === "attach") {
    const filename = field(input.fileName, 240, "PDF filename", true);
    requireValue(/\.pdf$/i.test(filename) && !/[\\/]/.test(filename), "Choose a PDF file.");
    const size = await getParts(store, input.parts);
    requireValue(
      size === input.size && size <= MAX_FILE,
      "The uploaded size does not match the selected file.",
    );
    file = {
      id: input.certificateId,
      fileName: filename,
      size,
      parts: input.parts,
      uploadedAt: now,
      uploadedBy: user.recordCard,
      ...calibration,
    };
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, etag } = await snapshot(store);
    let item = data.items.find((i) => i.id === input.itemId);
    const existing = item?.certificates.find((c) => c.id === input.certificateId);
    if (existing && file) {
      requireValue(
        existing.parts.join() === file.parts.join(),
        "This upload reference has already been used.",
        409,
      );
      return { item: expose(item), updatedAt: data.updatedAt };
    }
    requireValue(
      (item?.version ?? 0) === input.version,
      "This item changed since you opened it. Refresh its details and review your changes.",
      409,
    );
    validateUniqueTag(data, input.itemId, fields);
    if (file) {
      requireValue(
        !item?.certificates.some((c) => c.parts.join() === file.parts.join()),
        "This PDF is already attached to this item.",
        409,
      );
      if (!item) {
        item = { id: input.itemId, version: 0, certificates: [], currentId: file.id };
        data.items.push(item);
      }
      item.certificates.push(file);
    } else {
      requireValue(item && existing, "This item or certificate could not be found.", 404);
      Object.assign(existing, calibration);
    }
    Object.assign(item, fields);
    if (input.makeCurrent) item.currentId = input.certificateId;
    item.version++;
    item.updatedAt = data.updatedAt = now;
    const saved = await store.setJSON(
      RECORDS,
      data,
      etag ? { onlyIfMatch: etag } : { onlyIfNew: true },
    );
    if (saved.modified) return { item: expose(item), updatedAt: now };
  }
  throw new Problem(409, "Another upload is finishing. Refresh and try again.");
}
async function addPart(request, store) {
  const advertised = Number(request.headers.get("Content-Length"));
  requireValue(advertised <= CHUNK, "This file part is too large.", 413);
  const bytes = Buffer.from(await request.arrayBuffer());
  requireValue(
    bytes.length > 0 && bytes.length <= CHUNK,
    "This file part is empty or too large.",
    413,
  );
  const hash = createHash("sha256").update(bytes).digest("hex");
  await store.set("part/" + hash, bytes, {
    onlyIfNew: true,
    metadata: {
      size: bytes.length,
      pdfStart: bytes.subarray(0, 1024).includes(Buffer.from("%PDF-")),
    },
  });
  return json({ hash });
}
async function readPart(url, store) {
  const itemId = url.searchParams.get("item"),
    certId = url.searchParams.get("certificate"),
    number = url.searchParams.get("part");
  requireValue(
    UUID.test(itemId) && UUID.test(certId) && /^(?:0|[1-9]\d?)$/.test(number || ""),
    "Invalid certificate link.",
    404,
  );
  const { data } = await snapshot(store);
  const cert = data.items.find((i) => i.id === itemId)?.certificates.find((c) => c.id === certId);
  const key = cert?.parts[Number(number)];
  requireValue(key, "Certificate not found.", 404);
  const bytes = await store.get("part/" + key, { type: "arrayBuffer", consistency: "strong" });
  requireValue(bytes, "The stored PDF is unavailable.", 503);
  return new Response(bytes, {
    headers: {
      ...PRIVATE,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
    },
  });
}
export async function handleRequest(request, { getUser, openStore }) {
  try {
    const user = await getUser();
    requireValue(user, "Sign in to open the register.", 401);
    const roles = Array.isArray(user.roles) ? user.roles : [];
    const canEdit = roles.includes(ROLES.editor);
    requireValue(
      canEdit || roles.includes(ROLES.viewer),
      "Contact the register administrator to request access.",
      403,
    );
    const url = new URL(request.url),
      method = request.method;
    const isRegister = url.pathname === "/api/register",
      isPart = url.pathname === "/api/pdf-part";
    requireValue(isRegister || isPart, "Page not found.", 404);
    requireValue(["GET", "POST"].includes(method), "Method unavailable.", 405);
    if (method === "POST") {
      requireValue(canEdit, "Only calibration administrators can make changes.", 403);
      sameOrigin(request);
    }
    const store = openStore();
    if (isPart)
      return method === "POST" ? await addPart(request, store) : await readPart(url, store);
    if (method === "GET") {
      const { data } = await snapshot(store);
      return json({
        account: { recordCard: user.recordCard, canEdit, canManage: canEdit },
        items: data.items.map(expose),
        updatedAt: data.updatedAt,
      });
    }
    return json(await change(store, await readJson(request, 32000), user));
  } catch (error) {
    return failure(error);
  }
}
