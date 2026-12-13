import { createHash } from "node:crypto";
import { CHUNK, MAX_FILE, validDate } from "../src/model.mjs";
import { DEFAULT_CATEGORIES, normalizedName } from "../src/category-rules.mjs";
import {
  categoryFields,
  checkRuleChange,
  checkedUseStatus,
  field,
  itemFields,
  recordProgress,
} from "./register-fields.mjs";

const ROLES = { editor: "calibration-admin", viewer: "calibration-viewer" };
const RECORDS = "register-v1";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
import {
  PRIVATE,
  Problem,
  requireValue,
  json,
  readJson,
  sameOrigin,
  failure,
} from "./http.mjs";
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
function expose(item, canEdit = true) {
  return {
    ...item,
    useStatus: item.useStatus || "",
    progressHistory: (item.progressHistory ?? []).map(
      ({ updatedBy, ...entry }) => (canEdit ? { ...entry, updatedBy } : entry),
    ),
    certificates: item.certificates.map(({ parts, ...c }) => ({
      ...c,
      partCount: parts.length,
    })),
  };
}
async function snapshot(store) {
  const entry = await store.getWithMetadata(RECORDS, {
    type: "json",
    consistency: "strong",
  });
  const data = entry?.data || { items: [], updatedAt: null };
  data.categories ??= structuredClone(DEFAULT_CATEGORIES);
  return { data, etag: entry?.etag ?? null };
}
function commit(store, data, etag) {
  return store.setJSON(
    RECORDS,
    data,
    etag ? { onlyIfMatch: etag } : { onlyIfNew: true },
  );
}
async function saveCategory(store, input) {
  const rules = categoryFields(input.category),
    version = input.version;
  requireValue(
    Number.isSafeInteger(version) && version >= 0,
    "Reopen the category setup.",
  );
  const nameKey = normalizedName(rules.name);
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, etag } = await snapshot(store);
    const index = data.categories.findIndex(
      (r) => normalizedName(r.name) === nameKey,
    );
    const previous = data.categories[index];
    if (version === 0) {
      requireValue(!previous, "A category with this name already exists.", 409);
    } else {
      requireValue(
        previous?.version === version && previous.name === rules.name,
        "This category changed. Reopen its setup to review the current rules.",
        409,
      );
      for (const item of data.items.filter((i) => i.category === previous.name))
        checkRuleChange(item, previous, rules);
    }
    const saved = { ...rules, version: version + 1 };
    if (previous) data.categories[index] = saved;
    else data.categories.push(saved);
    data.updatedAt = new Date().toISOString();
    if ((await commit(store, data, etag)).modified)
      return { categories: data.categories, updatedAt: data.updatedAt };
  }
  throw new Problem(
    409,
    "The register changed. Reopen the category setup and try again.",
  );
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
  requireValue(
    parts[0].pdfStart === true,
    "This file does not have a PDF header.",
  );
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
  requireValue(
    input && ["attach", "edit", "progress"].includes(input.action),
    "Choose a valid action.",
  );
  const progressOnly = input.action === "progress";
  requireValue(
    UUID.test(input.itemId) && (progressOnly || UUID.test(input.certificateId)),
    "Invalid record reference.",
  );
  requireValue(
    Number.isSafeInteger(input.version) &&
      input.version >= 0 &&
      (progressOnly || typeof input.makeCurrent === "boolean"),
    "Refresh the register before saving.",
  );
  const calibration = progressOnly ? null : dates(input.dates),
    now = new Date().toISOString();
  let file = null;
  if (input.action === "attach") {
    const filename = field(input.fileName, 240, "PDF filename", true);
    requireValue(
      /\.pdf$/i.test(filename) && !/[\\/]/.test(filename),
      "Choose a PDF file.",
    );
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
    const existing = item?.certificates.find(
      (c) => c.id === input.certificateId,
    );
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
    if (progressOnly) {
      requireValue(item, "This item could not be found.", 404);
      recordProgress(item, input.progress, user, now);
      if (Object.hasOwn(input, "useStatus")) {
        item.useStatus = checkedUseStatus(input.useStatus, item.useStatus);
      }
    } else {
      const rule = data.categories.find(
        (r) => r.name === input.fields?.category,
      );
      const fields = itemFields(input.fields, rule, item);
      validateUniqueTag(data, input.itemId, fields);
      if (file) {
        requireValue(
          !item?.certificates.some((c) => c.parts.join() === file.parts.join()),
          "This PDF is already attached to this item.",
          409,
        );
        if (!item) {
          item = {
            id: input.itemId,
            version: 0,
            certificates: [],
            currentId: file.id,
          };
          data.items.push(item);
        }
        item.certificates.push(file);
      } else {
        requireValue(
          item && existing,
          "This item or certificate could not be found.",
          404,
        );
        Object.assign(existing, calibration);
      }
      Object.assign(item, fields);
      if (input.makeCurrent) item.currentId = input.certificateId;
      // Historical PDFs and older clients cannot change work in progress.
      if (
        item.currentId === input.certificateId &&
        Object.hasOwn(input.fields, "progress")
      )
        recordProgress(item, input.fields.progress, user, now);
    }
    item.version++;
    item.updatedAt = data.updatedAt = now;
    const saved = await commit(store, data, etag);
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
    UUID.test(itemId) &&
      UUID.test(certId) &&
      /^(?:0|[1-9]\d?)$/.test(number || ""),
    "Invalid certificate link.",
    404,
  );
  const { data } = await snapshot(store);
  const cert = data.items
    .find((i) => i.id === itemId)
    ?.certificates.find((c) => c.id === certId);
  const key = cert?.parts[Number(number)];
  requireValue(key, "Certificate not found.", 404);
  const bytes = await store.get("part/" + key, {
    type: "arrayBuffer",
    consistency: "strong",
  });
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
      requireValue(
        canEdit,
        "Only calibration administrators can make changes.",
        403,
      );
      sameOrigin(request);
    }
    const store = openStore();
    if (isPart)
      return method === "POST"
        ? await addPart(request, store)
        : await readPart(url, store);
    if (method === "GET") {
      const { data } = await snapshot(store);
      return json({
        account: { recordCard: user.recordCard, canEdit, canManage: canEdit },
        items: data.items.map((item) => expose(item, canEdit)),
        categories: data.categories,
        updatedAt: data.updatedAt,
      });
    }
    const input = await readJson(request, 48000);
    return json(
      input.action === "saveCategory"
        ? await saveCategory(store, input)
        : await change(store, input, user),
    );
  } catch (error) {
    return failure(error);
  }
}
