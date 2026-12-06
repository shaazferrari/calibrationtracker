import { CATEGORIES, AREAS, SENSOR, usesAreas } from "./model.mjs";
import { $, esc, htmlOptions, option, state } from "./ui.mjs";

export function fieldsMarkup(value) {
  return (
    '<label class="span-all">Equipment category<select id="f-category" required>' +
    option("", "Choose a category") +
    htmlOptions(CATEGORIES, value.category) +
    "</select></label>" +
    '<label>Item name<input id="f-name" required maxlength="120" value="' +
    esc(value.name) +
    '" placeholder="e.g. Digital density meter"></label>' +
    '<label>Serial or asset ID <input id="f-serial" maxlength="80" value="' +
    esc(value.serial) +
    '" placeholder="Optional"></label>' +
    '<div class="span-all" id="assignment-fields"></div>'
  );
}
export function dateMarkup(c) {
  return (
    '<label>Calibration done<input type="date" id="f-done" value="' +
    esc(c.done) +
    '"></label><label>Calibration due<input type="date" id="f-due" value="' +
    esc(c.due) +
    '"></label>'
  );
}
export const readDates = () => ({ done: $("f-done").value, due: $("f-due").value });
function renderAssignment(category, value) {
  const areaEl = $("assignment-fields");
  if (usesAreas(category)) {
    areaEl.innerHTML =
      '<fieldset><legend>Areas of use</legend><div class="checks">' +
      AREAS.map(
        (a) =>
          '<label class="check-pill"><input type="checkbox" name="area" value="' +
          esc(a) +
          '"' +
          (value.areas?.includes(a) ? " checked" : "") +
          ">" +
          esc(a) +
          "</label>",
      ).join("") +
      "</div></fieldset>";
  } else if (category === SENSOR) {
    const refs = [...new Set(state.items.map((i) => i.installedOn).filter(Boolean))].sort();
    areaEl.innerHTML =
      '<div class="form-grid"><label>Sensor assignment<select id="f-placement" required>' +
      option("", "Choose assignment") +
      option("installed", "Installed on refueller", value.placement) +
      option("retention", "In retention", value.placement) +
      "</select></label>" +
      '<label id="refueller-line">Refueller ID<input id="f-refueller" placeholder="e.g. RF-16" list="known-refuellers" maxlength="80" value="' +
      esc(value.installedOn) +
      '"></label></div><datalist id="known-refuellers">' +
      htmlOptions(refs) +
      "</datalist>";
    const setRef = () => {
      const installed = $("f-placement").value === "installed";
      $("refueller-line").hidden = !installed;
      $("f-refueller").disabled = !installed;
      $("f-refueller").required = installed;
    };
    $("f-placement").onchange = setRef;
    setRef();
  } else {
    areaEl.replaceChildren();
  }
  areaEl.hidden = !areaEl.childElementCount;
}
export function bindFields(value) {
  renderAssignment($("f-category").value, value);
  $("f-category").onchange = () => renderAssignment($("f-category").value, readFields());
}
export function readFields() {
  return {
    category: $("f-category").value,
    name: $("f-name").value.trim(),
    serial: $("f-serial").value.trim(),
    areas: [...document.querySelectorAll('input[name="area"]:checked')].map((el) => el.value),
    placement: $("f-placement")?.value || "",
    installedOn: $("f-placement")?.value === "installed" ? $("f-refueller").value.trim() : "",
  };
}
export function checkDates() {
  const { done, due } = readDates();
  if (done && due && due < done) throw new Error("The due date must be on or after the done date.");
}
