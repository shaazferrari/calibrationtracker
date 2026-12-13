import {
  PROGRESS,
  latestProgress,
  progressLabel,
  showDate,
  today,
} from "./model.mjs";
import { USE } from "./category-rules.mjs";
import {
  $,
  esc,
  option,
  dialog,
  state,
  message,
  applySaved,
  modalBusy,
  saveRecord,
} from "./ui.mjs";

export function progressBadge(item) {
  const entry = latestProgress(item);
  return (
    '<span class="badge stage-' +
    esc(entry.stage || "unrecorded") +
    '">' +
    esc(progressLabel(entry.stage)) +
    "</span>"
  );
}
export function returnInfo(entry, day) {
  if (entry.stage !== "sent") return "";
  if (entry.expectedReturn) {
    const late = entry.expectedReturn < day;
    return (
      '<span class="small return-date' +
      (late ? " late" : "") +
      '">' +
      (late ? "Return overdue · " : "Expected back · ") +
      showDate(entry.expectedReturn) +
      "</span>"
    );
  }
  return entry.sentOn
    ? '<span class="small return-date">Sent · ' +
        showDate(entry.sentOn) +
        "</span>"
    : "";
}

export function progressFields(item) {
  const v = latestProgress(item);
  return (
    '<label id="progress-field">Calibration progress<select id="f-progress">' +
    option("", "Not recorded", v.stage) +
    Object.entries(PROGRESS)
      .map(([key, label]) => option(key, label, v.stage))
      .join("") +
    '</select></label><p class="note span-all" id="progress-hint" aria-live="polite" hidden></p>' +
    '<div id="dispatch-dates" class="form-grid span-all" hidden>' +
    '<label>Date sent (optional)<input type="date" id="f-sent" max="' +
    today() +
    '" value="' +
    esc(v.sentOn) +
    '"></label>' +
    '<label>Expected return (optional)<input type="date" id="f-return" value="' +
    esc(v.expectedReturn) +
    '"></label></div>'
  );
}

export function bindProgress(currentCheckbox = null) {
  const progress = $("f-progress"),
    sent = $("f-sent"),
    dueBack = $("f-return"),
    hint = $("progress-hint"),
    use = $("f-use");
  const update = () => {
    const historical = currentCheckbox && !currentCheckbox.checked;
    const dispatched = !historical && progress.value === "sent";
    $("progress-field").hidden = progress.disabled = !!historical;
    $("dispatch-dates").hidden = sent.disabled = dueBack.disabled = !dispatched;
    dueBack.min = sent.value;
    hint.textContent = historical
      ? "Filing a historical PDF leaves calibration progress unchanged."
      : dispatched && use.value === "inUse"
        ? "This item is marked In use. If it has been taken out of service, change Use status to Not in use."
        : progress.value === "calibrated"
          ? "Select Calibrated once the certificate has been checked. Due status still follows the current certificate."
          : progress.value === "awaitingCertificate"
            ? "Calibration is complete and the certificate is still outstanding."
            : "";
    hint.hidden = !hint.textContent;
  };
  progress.addEventListener("change", update);
  sent.addEventListener("input", update);
  use.addEventListener("change", update);
  currentCheckbox?.addEventListener("change", update);
  update();
  return update;
}

export function readProgress() {
  const stage = $("f-progress").value;
  return {
    stage,
    sentOn: stage === "sent" ? $("f-sent").value : "",
    expectedReturn: stage === "sent" ? $("f-return").value : "",
  };
}

const stamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Indian/Maldives",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
export function progressSection(item) {
  const current = latestProgress(item),
    entries = item.progressHistory ?? [];
  const details = (entry) =>
    [
      entry.sentOn ? "Sent " + showDate(entry.sentOn) : "",
      entry.expectedReturn
        ? "Expected back " + showDate(entry.expectedReturn)
        : "",
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    '<section class="progress-section"><div class="split-head"><h3>Calibration progress</h3>' +
    (state.account.canEdit
      ? '<button class="link-btn" type="button" id="update-progress">Update progress</button>'
      : "") +
    "</div>" +
    progressBadge(item) +
    (details(current)
      ? '<span class="small">' + details(current) + "</span>"
      : "") +
    (entries.length
      ? '<details class="progress-log"><summary>Progress history (' +
        entries.length +
        ")</summary><ol>" +
        [...entries]
          .reverse()
          .map(
            (entry) =>
              "<li><strong>" +
              esc(progressLabel(entry.stage)) +
              "</strong>" +
              (details(entry)
                ? '<span class="small">' + details(entry) + "</span>"
                : "") +
              '<span class="small">Recorded ' +
              stamp.format(new Date(entry.updatedAt)) +
              " MVT" +
              (entry.updatedBy ? " · " + esc(entry.updatedBy) : "") +
              "</span></li>",
          )
          .join("") +
        "</ol></details>"
      : "") +
    "</section>"
  );
}
export function editProgress(item, onBack) {
  if (!state.account?.canEdit) return;
  dialog(
    "Update calibration progress",
    [item.name, item.serial].filter(Boolean).join(" · "),
    '<form id="progress-form"><div class="form-grid"><label>Use status<select id="f-use">' +
      (!item.useStatus ? option("", "Not recorded") : "") +
      Object.entries(USE)
        .map(([k, v]) => option(k, v, item.useStatus))
        .join("") +
      "</select></label>" +
      progressFields(item) +
      "</div>" +
      '<p class="note">This update keeps the current PDF, its dates and the recorded assignment. Use Edit item details to change an installation.</p>' +
      '<p class="message" id="progress-message" role="status" hidden></p><div class="form-actions"><button class="secondary" id="progress-back" type="button">Back</button><button class="primary" id="progress-save" type="submit">Save progress</button></div></form>',
  );
  bindProgress();
  $("progress-back").onclick = onBack;
  const form = $("progress-form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const progress = readProgress(),
      useStatus = $("f-use").value;
    const controls = Array.from(form.elements),
      old = controls.map((el) => el.disabled);
    modalBusy(true);
    controls.forEach((el) => (el.disabled = true));
    try {
      const result = await saveRecord({
        action: "progress",
        itemId: item.id,
        version: item.version,
        progress,
        useStatus,
      });
      if (!state.account || !form.isConnected) return;
      applySaved(result);
      onBack();
    } catch (err) {
      if (!form.isConnected) return;
      message("progress-message", err.message, true);
      if (err.status === 409)
        document.dispatchEvent(new Event("reload-register"));
    } finally {
      modalBusy(false);
      controls.forEach((el, i) => (el.disabled = old[i]));
    }
  };
}
