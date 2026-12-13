import { suggestedDue, showDate } from "./model.mjs";
import { USE, installationLabels } from "./category-rules.mjs";
import { $, esc, htmlOptions, option, state } from "./ui.mjs";
import { progressFields, bindProgress, readProgress } from "./progress.mjs";

export function fieldsMarkup(value) {
  return (
    '<label class="span-all">Equipment category<select id="f-category" required>' +
    option("", "Choose a category") +
    htmlOptions(
      state.categories.map((r) => r.name),
      value.category,
    ) +
    '</select></label><label>Item name<input id="f-name" required maxlength="120" value="' +
    esc(value.name) +
    '" placeholder="e.g. Digital density meter"></label>' +
    '<label>Serial or asset ID<input id="f-serial" maxlength="80" value="' +
    esc(value.serial) +
    '" placeholder="Optional"></label>' +
    '<label>Use status<select id="f-use" required>' +
    option("", "Choose use status") +
    Object.entries(USE)
      .map(([key, label]) => option(key, label, value.useStatus))
      .join("") +
    "</select></label>" +
    progressFields(value) +
    '<div class="span-all" id="assignment-fields"></div>'
  );
}
export function dateMarkup(c) {
  return (
    '<label>Calibration done<input type="date" id="f-done" value="' +
    esc(c.done) +
    '"></label><label>Calibration due<input type="date" id="f-due" value="' +
    esc(c.due) +
    '"></label><div class="span-all" id="due-hint" aria-live="polite" hidden><button class="link-btn" type="button" id="use-suggested-due"></button></div>'
  );
}
export const readDates = () => ({
  done: $("f-done").value,
  due: $("f-due").value,
});
function areaInputs(rule, value) {
  if (rule.areaMode === "none") return "";
  return (
    "<fieldset><legend>Areas of use" +
    (rule.areaMode === "required" ? " (choose at least one)" : "") +
    '</legend><div class="checks">' +
    rule.areas
      .map(
        (area) =>
          '<label class="check-pill"><input type="checkbox" name="area" value="' +
          esc(area) +
          '"' +
          (value.areas?.includes(area) ? " checked" : "") +
          ">" +
          esc(area) +
          "</label>",
      )
      .join("") +
    "</div></fieldset>"
  );
}
function installInputs(rule, value) {
  if (rule.installMode === "none") return "";
  const labels = installationLabels(rule);
  const choices = rule.allowedIds.length
    ? '<select id="f-refueller">' +
      option("", "Choose an ID") +
      htmlOptions(rule.allowedIds, value.installedOn) +
      "</select>"
    : '<input id="f-refueller" maxlength="80" placeholder="' +
      labels.example +
      '" list="known-installations" value="' +
      esc(value.installedOn) +
      '">';
  const known = [
    ...new Set(
      state.items
        .filter((i) => i.category === rule.name)
        .map((i) => i.installedOn)
        .filter(Boolean),
    ),
  ].sort();
  const placement =
    value.placement ||
    (rule.installMode === "required" && !rule.allowRetention
      ? "installed"
      : "");
  return (
    '<div class="form-grid"><label>Installation assignment<select id="f-placement"' +
    (rule.installMode === "required" ? " required" : "") +
    ">" +
    option(
      "",
      rule.installMode === "required" ? "Choose assignment" : "Unassigned",
    ) +
    option("installed", labels.installed, placement) +
    (rule.allowRetention
      ? option("retention", "In retention", placement)
      : "") +
    '</select></label><label id="installation-line">' +
    labels.id +
    choices +
    '</label></div><datalist id="known-installations">' +
    htmlOptions(known) +
    "</datalist>"
  );
}
function renderAssignment(rule, v) {
  const el = $("assignment-fields");
  el.innerHTML = rule ? areaInputs(rule, v) + installInputs(rule, v) : "";
  el.hidden = !el.childElementCount;
  if (!$("f-placement")) return;
  const setInstallation = () => {
    const installed = $("f-placement").value === "installed";
    $("installation-line").hidden = !installed;
    $("f-refueller").disabled = !installed;
    $("f-refueller").required = installed;
  };
  $("f-placement").onchange = setInstallation;
  setInstallation();
}
function readAssignment() {
  const placement = $("f-placement")?.value || "";
  return {
    areas: [...document.querySelectorAll('input[name="area"]:checked')].map(
      (el) => el.value,
    ),
    placement,
    installedOn: placement === "installed" ? $("f-refueller").value.trim() : "",
  };
}
export function bindFields(value) {
  const updateProgress = bindProgress($("as-current") || $("make-current"));
  const category = $("f-category"),
    drafts = new Map();
  let selected = category.value;
  const rule = () => state.categories.find((r) => r.name === selected);
  function updateHint() {
    const due = suggestedDue($("f-done").value, rule()?.interval);
    $("due-hint").hidden = !due || !!$("f-due").value;
    $("use-suggested-due").textContent = due
      ? "Use suggested due date · " + showDate(due)
      : "";
    $("use-suggested-due").onclick = () => {
      $("f-due").value = due;
      $("f-due").dispatchEvent(new Event("change"));
    };
  }
  renderAssignment(rule(), value);
  category.onchange = () => {
    drafts.set(selected, readAssignment());
    selected = category.value;
    renderAssignment(rule(), drafts.get(selected) || {});
    updateHint();
  };
  for (const id of ["f-done", "f-due"]) {
    $(id).addEventListener("input", updateHint);
    $(id).addEventListener("change", updateHint);
  }
  updateHint();
  return updateProgress;
}
export function readFields() {
  return {
    category: $("f-category").value,
    name: $("f-name").value.trim(),
    serial: $("f-serial").value.trim(),
    useStatus: $("f-use").value,
    ...($("f-progress").disabled ? {} : { progress: readProgress() }),
    ...readAssignment(),
  };
}
export function checkDates() {
  const { done, due } = readDates();
  if (done && due && due < done)
    throw new Error("The due date must be on or after the done date.");
}
