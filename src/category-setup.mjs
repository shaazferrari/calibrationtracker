import {
  AREAS,
  TYPES,
  MODES,
  INTERVAL_MAX,
  newCategory,
  normalizedName,
  intervalLabel,
} from "./category-rules.mjs";
import {
  $,
  esc,
  icon,
  option,
  state,
  dialog,
  message,
  modalBusy,
  saveRecord,
} from "./ui.mjs";

const options = (values, selected) =>
  Object.entries(values)
    .map(([v, label]) => option(v, label, selected))
    .join("");
const lines = (v) =>
  v
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const steps = ["Equipment type", "Assignment rules", "Calibration timing"];

export function openCategories(notice = "") {
  if (!state.account?.canManage) return;
  dialog(
    "Equipment categories",
    "",
    '<div class="split-head"><span>' +
      state.categories.length +
      ' categories</span><button class="primary" id="add-category">' +
      icon("plus") +
      'Add category</button></div><p class="message" hidden id="category-notice" role="status"></p>' +
      '<ul class="staff-list">' +
      state.categories
        .map(
          (r) =>
            "<li><div><strong>" +
            esc(r.name) +
            '</strong><span class="row-sub">' +
            esc(
              TYPES[r.kind] +
                " · " +
                intervalLabel(r.interval) +
                " · " +
                r.warningDays +
                "-day warning",
            ) +
            '</span></div><button class="link-btn" data-rule="' +
            esc(r.name) +
            '" aria-label="Edit ' +
            esc(r.name) +
            '">Edit rules</button></li>',
        )
        .join("") +
      "</ul>",
  );
  message("category-notice", notice);
  $("add-category").onclick = () => wizard(newCategory(), 0);
  document.querySelectorAll("[data-rule]").forEach((b) => {
    b.onclick = () =>
      wizard(
        structuredClone(
          state.categories.find((r) => r.name === b.dataset.rule),
        ),
        0,
      );
  });
}
function identity(r) {
  return (
    '<div class="form-grid"><label class="span-all">Category name<input id="cat-name" maxlength="80" required ' +
    (r.version ? "readonly " : "") +
    'value="' +
    esc(r.name) +
    '" placeholder="e.g. Pressure gauges"></label>' +
    '<label class="span-all">Equipment type<select id="cat-kind">' +
    options(TYPES, r.kind) +
    "</select></label></div>"
  );
}
function assignments(r) {
  const areaList = r.areas.length ? r.areas : AREAS;
  const vehicle = r.kind === "vehicle";
  return (
    '<div class="form-grid"><label class="span-all">Areas of use<select id="cat-area-mode">' +
    options(MODES, r.areaMode) +
    '</select></label><label class="span-all" id="cat-area-line">Allowed areas' +
    '<textarea id="cat-areas" rows="4" class="rule-list" aria-describedby="area-help">' +
    esc(areaList.join("\n")) +
    '</textarea><span id="area-help" class="field-note">Enter one area per line. Staff can select more than one.</span></label>' +
    (r.kind !== "portable"
      ? '<label class="span-all">Installation assignment<select id="cat-install-mode">' +
        options(MODES, r.installMode) +
        '</select></label><div class="span-all rule-extra" id="cat-install-lines">' +
        "<label>Allowed " +
        (vehicle ? "vehicle" : "facility equipment") +
        ' IDs<textarea class="rule-list" id="cat-ids" rows="3" aria-describedby="ids-help">' +
        esc(r.allowedIds.join("\n")) +
        '</textarea><span id="ids-help" class="field-note">Enter one ID per line. Leave blank to allow any ID.</span></label>' +
        '<label class="check-line"><input type="checkbox" id="cat-retention"' +
        (r.allowRetention ? " checked" : "") +
        ">Allow items to be held in retention</label></div>"
      : "") +
    "</div>"
  );
}
function timing(r) {
  return (
    '<div class="form-grid"><label>Calibration interval<input id="cat-interval" type="number" step="1" min="1" value="' +
    esc(r.interval?.value ?? "") +
    '" placeholder="Optional"></label><label>Interval unit<select id="cat-unit">' +
    options(
      { days: "Days", months: "Months", years: "Years" },
      r.interval?.unit || "months",
    ) +
    '</select></label><p class="span-all note">An interval suggests a due date from the calibration done date. You can confirm or enter the certificate’s own date.</p>' +
    '<label>Advance warning (days)<input id="cat-warning" type="number" min="0" max="36500" step="1" required value="' +
    esc(r.warningDays) +
    '"></label><p class="span-all note">The register shows Due soon during this period. Enter 0 to flag the due date itself.</p></div>'
  );
}
function bindStep(step) {
  if (step === 1) {
    const sync = () => {
      const areas = $("cat-area-mode").value !== "none";
      $("cat-area-line").hidden = !areas;
      $("cat-areas").required = areas;
      if ($("cat-install-lines"))
        $("cat-install-lines").hidden = $("cat-install-mode").value === "none";
    };
    $("cat-area-mode").onchange = sync;
    if ($("cat-install-mode")) $("cat-install-mode").onchange = sync;
    sync();
  }
  if (step === 2) {
    const limit = () => {
      $("cat-interval").max = INTERVAL_MAX[$("cat-unit").value];
    };
    $("cat-unit").onchange = limit;
    limit();
  }
}
function readStep(step, r) {
  if (step === 0) {
    r.name = $("cat-name").value.trim();
    r.kind = $("cat-kind").value;
    if (r.kind === "portable") {
      r.installMode = "none";
      r.allowRetention = false;
      r.allowedIds = [];
    }
  } else if (step === 1) {
    r.areaMode = $("cat-area-mode").value;
    r.areas = r.areaMode === "none" ? [] : lines($("cat-areas").value);
    r.installMode = $("cat-install-mode")?.value || "none";
    r.allowRetention = r.installMode !== "none" && $("cat-retention").checked;
    r.allowedIds = r.installMode === "none" ? [] : lines($("cat-ids").value);
  } else {
    const count = $("cat-interval").value;
    r.interval = count
      ? { value: Number(count), unit: $("cat-unit").value }
      : null;
    r.warningDays =
      $("cat-warning").value === "" ? "" : Number($("cat-warning").value);
  }
}
function wizard(r, step) {
  const title = r.version ? "Edit category rules" : "Add equipment category";
  dialog(
    title,
    "Step " +
      (step + 1) +
      " of 3 · " +
      steps[step] +
      (step ? " · " + r.name : ""),
    '<form id="cat-form">' +
      [identity, assignments, timing][step](r) +
      '<p class="message" hidden role="status" id="cat-error"></p><div class="form-actions">' +
      '<button class="secondary" type="button" id="cat-back">' +
      (step ? "Back" : "Categories") +
      '</button><button class="primary" type="submit" id="cat-next">' +
      (step === 2 ? "Save category" : "Next") +
      "</button></div></form>",
  );
  bindStep(step);
  const form = $("cat-form");
  form.querySelector("input, select")?.focus();
  $("cat-back").onclick = () => {
    if (!step) return openCategories();
    readStep(step, r);
    wizard(r, step - 1);
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    readStep(step, r);
    if (step === 0 && !r.name)
      return message("cat-error", "Enter a category name.", true);
    if (
      !r.version &&
      step === 0 &&
      state.categories.some(
        (c) => normalizedName(c.name) === normalizedName(r.name),
      )
    )
      return message(
        "cat-error",
        "A category with this name already exists.",
        true,
      );
    if (step === 1 && r.areaMode !== "none" && !r.areas.length)
      return message("cat-error", "Enter at least one allowed area.", true);
    if (step !== 2) return wizard(r, step + 1);
    $("cat-next").disabled = $("cat-back").disabled = true;
    modalBusy(true);
    try {
      const result = await saveRecord({
        action: "saveCategory",
        version: r.version,
        category: r,
      });
      if (!state.account || !form.isConnected) return;
      state.categories = result.categories;
      state.updatedAt = result.updatedAt;
      document.dispatchEvent(new Event("register-changed"));
      openCategories("Saved “" + r.name + "”.");
    } catch (err) {
      if (!form.isConnected) return;
      message("cat-error", err.message, true);
      if (err.status === 409)
        document.dispatchEvent(new Event("reload-register"));
    } finally {
      if (form.isConnected) {
        $("cat-next").disabled = $("cat-back").disabled = false;
        modalBusy(false);
      }
    }
  };
}
