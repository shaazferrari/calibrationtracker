import {
  STATUS,
  PROGRESS,
  latestProgress,
  progressLabel,
  assignment,
  currentCert,
  showDate,
  status,
  today,
} from "./model.mjs";
import {
  $,
  esc,
  icon,
  icons,
  option,
  htmlOptions,
  state,
  request,
  message,
} from "./ui.mjs";
import { DEFAULT_CATEGORIES, USE, useLabel } from "./category-rules.mjs";
import { openCategories } from "./category-setup.mjs";
import { openUpload } from "./upload.mjs";
import { openItem } from "./details.mjs";
import { progressBadge, returnInfo, editProgress } from "./progress.mjs";

const statKinds = [
  ["", "All items", "files"],
  ["overdue", "Overdue", "circle-alert"],
  ["soon", "Due soon", "clock-3"],
  ["unknown", "No due date", "calendar-x-2"],
  ["sent", "Sent for calibration", "truck"],
];
const filters = [
  "search",
  "category-filter",
  "assignment-filter",
  "status-filter",
  "use-filter",
  "progress-filter",
];
let epoch = 0,
  latestLoad = 0;
export function wipe() {
  epoch++;
  latestLoad++;
  state.items = [];
  state.categories = [];
  state.account = null;
  state.updatedAt = null;
  if ($("modal").open) $("modal").close();
  $("workspace").hidden = true;
  $("user-tools").hidden = true;
  $("access").hidden = false;
  $("record-content").replaceChildren();
  $("stats").replaceChildren();
  $("account-label").textContent = "";
  $("assignment-filter").replaceChildren();
  $("category-filter").replaceChildren();
  $("found").textContent = "";
  $("sync-text").textContent = "";
  $("record-count").textContent = "";
  filters.forEach((f) => ($(f).value = ""));
  message("notice", "");
}
export async function reload() {
  const generation = epoch,
    token = ++latestLoad;
  const res = await request("/api/register"),
    data = await res.json();
  if (generation !== epoch || token !== latestLoad) return;
  state.items = data.items;
  state.categories = data.categories || DEFAULT_CATEGORIES;
  state.updatedAt = data.updatedAt;
  state.account = data.account;
  $("workspace").hidden = false;
  $("user-tools").hidden = false;
  $("access").hidden = true;
  $("upload").hidden = !state.account.canEdit;
  $("manage-staff").hidden = !state.account.canManage;
  $("manage-categories").hidden = !state.account.canManage;
  $("account-label").textContent =
    state.account.recordCard +
    " · " +
    (state.account.canEdit ? "Administrator" : "Viewer");
  render();
}
async function silentReload() {
  if (!state.account || document.hidden) return;
  try {
    await reload();
  } catch (err) {
    if (state.account) message("notice", err.message, true);
  }
}
function listAssignments() {
  const select = $("assignment-filter"),
    old = select.value;
  const refs = [
    ...new Set(state.items.map((i) => i.installedOn).filter(Boolean)),
  ].sort();
  const areas = [...new Set(state.categories.flatMap((r) => r.areas))];
  select.innerHTML =
    option("", "All assignments") +
    (areas.length
      ? '<optgroup label="Areas of use">' +
        areas.map((a) => option("area:" + a, a, old)).join("") +
        "</optgroup>"
      : "") +
    option("installed", "Installed", old) +
    option("retention", "In retention", old) +
    (refs.length
      ? '<optgroup label="Installation IDs">' +
        refs.map((r) => option("ref:" + r, r, old)).join("") +
        "</optgroup>"
      : "");
}
function matches(i, f, rule) {
  if (f.category && i.category !== f.category) return false;
  if (
    f.status &&
    status(currentCert(i).due, f.day, rule?.warningDays) !== f.status
  )
    return false;
  if (f.progress && (latestProgress(i).stage || "unrecorded") !== f.progress)
    return false;
  if (f.use && (i.useStatus || "unrecorded") !== f.use) return false;
  if (
    f.assignment.startsWith("area:") &&
    !i.areas.includes(f.assignment.slice(5))
  )
    return false;
  if (
    f.assignment.startsWith("ref:") &&
    i.installedOn !== f.assignment.slice(4)
  )
    return false;
  if (
    ["installed", "retention"].includes(f.assignment) &&
    i.placement !== f.assignment
  )
    return false;
  return (
    !f.search ||
    [
      i.name,
      i.serial,
      i.category,
      i.installedOn,
      progressLabel(latestProgress(i).stage),
      assignment(i, rule),
      ...i.certificates.map((c) => c.fileName),
    ]
      .join(" ")
      .toLowerCase()
      .includes(f.search)
  );
}
function render() {
  if (!state.account) return;
  const day = today();
  const rules = new Map(state.categories.map((r) => [r.name, r]));
  const cat = $("category-filter");
  cat.innerHTML =
    option("", "All categories") + htmlOptions([...rules.keys()], cat.value);
  const f = {
    search: $("search").value.trim().toLowerCase(),
    category: $("category-filter").value,
    assignment: $("assignment-filter").value,
    status: $("status-filter").value,
    use: $("use-filter").value,
    progress: $("progress-filter").value,
    day,
  };
  listAssignments();
  f.assignment = $("assignment-filter").value;
  const counts = { overdue: 0, soon: 0, current: 0, unknown: 0, sent: 0 };
  for (const i of state.items) {
    if (latestProgress(i).stage === "sent") counts.sent++;
    counts[
      status(currentCert(i).due, day, rules.get(i.category)?.warningDays)
    ]++;
  }
  const preset =
    f.progress === "sent" && !f.status ? "sent" : !f.progress ? f.status : null;
  $("stats").innerHTML = statKinds
    .map(
      ([key, label, glyph]) =>
        '<button class="stat" type="button" data-stat="' +
        key +
        '" aria-pressed="' +
        (key === preset &&
          !f.category &&
          !f.assignment &&
          !f.use &&
          !f.search) +
        '"><span><span class="stat-label">' +
        label +
        '</span><span class="stat-number">' +
        (key ? counts[key] : state.items.length) +
        '</span></span><span class="stat-icon t-' +
        key +
        '">' +
        icon(glyph) +
        "</span></button>",
    )
    .join("");
  document.querySelectorAll("[data-stat]").forEach(
    (b) =>
      (b.onclick = () => {
        // Totals are register-wide. A card opens exactly the items in its count.
        filters.forEach((id) => ($(id).value = ""));
        const key = b.dataset.stat;
        $(key === "sent" ? "progress-filter" : "status-filter").value = key;
        render();
      }),
  );
  const rows = state.items
    .filter((i) => matches(i, f, rules.get(i.category)))
    .sort(
      (a, b) =>
        (currentCert(a).due || "9999").localeCompare(
          currentCert(b).due || "9999",
        ) || a.name.localeCompare(b.name),
    );
  $("found").textContent = String(rows.length);
  $("sync-text").textContent = state.updatedAt
    ? "Last updated " +
      new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Indian/Maldives",
      }).format(new Date(state.updatedAt)) +
      " MVT"
    : "No certificates uploaded yet";
  $("record-count").textContent =
    rows.length +
    " of " +
    state.items.length +
    " item" +
    (state.items.length === 1 ? "" : "s");
  $("clear-filters").hidden = !filters.some((id) => $(id).value);
  if (!rows.length) {
    const empty = !state.items.length;
    $("record-content").innerHTML =
      '<div class="empty"><span class="empty-icon">' +
      icon("folder-open") +
      "</span><h3>" +
      (empty ? "No calibration equipment yet" : "No matching equipment") +
      "</h3><p>" +
      (empty
        ? state.account.canEdit
          ? "Upload a calibration PDF to add your first item."
          : "Items will appear here when an administrator uploads certificates."
        : "Change the search or filters to see more items.") +
      "</p>" +
      (empty && state.account.canEdit
        ? '<button class="link-btn" id="upload-first">Upload a certificate</button>'
        : "") +
      "</div>";
    if ($("upload-first")) $("upload-first").onclick = () => openUpload();
  } else {
    $("record-content").innerHTML =
      '<div class="table-scroll"><table><thead><tr><th>Calibration item</th><th>Use status</th><th>Calibration progress</th><th>Assignment</th><th>Last done</th><th>Next due</th><th>Due status</th></tr></thead><tbody>' +
      rows
        .map((i) => {
          const c = currentCert(i),
            key = status(c.due, day, rules.get(i.category)?.warningDays);
          return (
            '<tr><td><button class="item-link" data-item="' +
            esc(i.id) +
            '"><strong>' +
            esc(i.name) +
            '</strong><span class="row-sub">' +
            esc(i.category) +
            (i.serial ? " · " + esc(i.serial) : "") +
            '</span></button></td><td data-label="Use status"><span class="badge use-' +
            esc(i.useStatus || "unrecorded") +
            '">' +
            esc(useLabel(i.useStatus)) +
            '</span></td><td data-label="Calibration progress" class="progress-cell">' +
            (state.account.canEdit
              ? '<button class="progress-button" type="button" data-progress="' +
                esc(i.id) +
                '" aria-label="Update calibration progress for ' +
                esc(i.name) +
                (i.serial ? " · " + esc(i.serial) : "") +
                " · " +
                esc(progressLabel(latestProgress(i).stage)) +
                '">' +
                progressBadge(i) +
                icon("pencil") +
                "</button>"
              : progressBadge(i)) +
            returnInfo(latestProgress(i), day) +
            '</td><td data-label="Assignment">' +
            esc(assignment(i, rules.get(i.category))) +
            '</td><td data-label="Last done" class="nowrap">' +
            showDate(c.done) +
            '</td><td data-label="Next due" class="nowrap">' +
            showDate(c.due) +
            '</td><td data-label="Due status"><span class="badge t-' +
            key +
            '">' +
            STATUS[key] +
            "</span></td></tr>"
          );
        })
        .join("") +
      "</tbody></table></div>";
    document
      .querySelectorAll("[data-item]")
      .forEach((b) => (b.onclick = () => openItem(b.dataset.item)));
    document.querySelectorAll("[data-progress]").forEach(
      (b) =>
        (b.onclick = () => {
          const item = state.items.find((i) => i.id === b.dataset.progress);
          if (item) editProgress(item, () => openItem(item.id));
        }),
    );
  }
  icons();
}
$("progress-filter").innerHTML =
  option("", "All progress stages") +
  Object.entries(PROGRESS)
    .map(([v, label]) => option(v, label))
    .join("") +
  option("unrecorded", "Not recorded");
$("use-filter").innerHTML =
  option("", "All use statuses") +
  Object.entries(USE)
    .map(([v, label]) => option(v, label))
    .join("") +
  option("unrecorded", "Not recorded");
$("manage-categories").onclick = () => openCategories();
$("status-filter").innerHTML =
  option("", "All due statuses") +
  Object.entries(STATUS)
    .map(([v, label]) => option(v, label))
    .join("");
$("upload").onclick = () => openUpload();
$("clear-filters").onclick = () => {
  filters.forEach((id) => ($(id).value = ""));
  render();
};
filters.forEach((id) =>
  $(id).addEventListener(id === "search" ? "input" : "change", render),
);
$("refresh").onclick = async () => {
  const b = $("refresh");
  b.disabled = true;
  try {
    await reload();
    if (state.account) message("notice", "Register refreshed.");
  } catch (e) {
    if (state.account) message("notice", e.message, true);
  } finally {
    b.disabled = false;
  }
};
document.addEventListener("register-changed", () => {
  latestLoad++;
  render();
});
document.addEventListener("reload-register", silentReload);
window.addEventListener("focus", silentReload);
setInterval(silentReload, 60000);
