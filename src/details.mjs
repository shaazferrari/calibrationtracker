import {
  currentCert,
  showDate,
  status,
  STATUS,
  today,
  assignment,
} from "./model.mjs";
import { TYPES, useLabel, intervalLabel } from "./category-rules.mjs";
import {
  $,
  esc,
  icon,
  icons,
  state,
  message,
  dialog,
  formatSize,
  request,
  pdfUrl,
  modalBusy,
  saveRecord,
  applySaved,
} from "./ui.mjs";
import {
  fieldsMarkup,
  dateMarkup,
  bindFields,
  readFields,
  readDates,
  checkDates,
} from "./forms.mjs";
import { openUpload } from "./upload.mjs";
import { progressSection, editProgress } from "./progress.mjs";
function badge(c, rule) {
  const key = status(c.due, today(), rule?.warningDays);
  return '<span class="badge t-' + key + '">' + esc(STATUS[key]) + "</span>";
}
const pair = (label, value) =>
  "<div><dt>" + esc(label) + "</dt><dd>" + esc(value || "—") + "</dd></div>";
export function openItem(id) {
  const item = state.items.find((i) => i.id === id);
  if (!item) return;
  const active = currentCert(item),
    admin = state.account?.canEdit;
  const order = [...item.certificates].sort(
    (a, b) =>
      Number(b.id === item.currentId) - Number(a.id === item.currentId) ||
      b.uploadedAt.localeCompare(a.uploadedAt),
  );
  const rule = state.categories.find((r) => r.name === item.category);
  dialog(
    item.name,
    item.category,
    '<dl class="details-grid">' +
      pair("Serial or asset ID", item.serial) +
      pair("Use status", useLabel(item.useStatus)) +
      (rule ? pair("Equipment type", TYPES[rule.kind]) : "") +
      pair("Assignment", assignment(item, rule)) +
      (rule
        ? pair("Calibration interval", intervalLabel(rule.interval)) +
          pair("Advance warning", rule.warningDays + " days")
        : "") +
      pair("Calibration done", showDate(active.done)) +
      pair("Calibration due", showDate(active.due)) +
      "</dl>" +
      '<div class="due-summary">Due status ' +
      badge(active, rule) +
      "</div>" +
      (admin
        ? '<div class="doc-actions"><button class="action-link" id="edit-item">' +
          icon("pencil") +
          "Edit item details</button></div>"
        : "") +
      progressSection(item) +
      '<div class="section-line"><div class="split-head"><h3>Certificates</h3>' +
      (admin
        ? '<button class="link-btn" id="add-to-item">Add certificate</button>'
        : "") +
      "</div>" +
      order
        .map(
          (c) =>
            '<article class="doc"><span class="file-badge">PDF</span><div class="doc-main"><strong>' +
            esc(c.fileName) +
            "</strong>" +
            (c.id === item.currentId
              ? '<span class="current-tag">Current certificate</span>'
              : "") +
            '<span class="small">Done ' +
            showDate(c.done) +
            " · Due " +
            showDate(c.due) +
            " · " +
            formatSize(c.size) +
            '</span><span class="small">Uploaded ' +
            showDate(c.uploadedAt.slice(0, 10)) +
            '</span><div class="doc-actions"><button class="action-link" data-view="' +
            esc(c.id) +
            '">' +
            icon("external-link") +
            "View PDF</button>" +
            (admin
              ? '<button class="action-link" data-edit="' +
                esc(c.id) +
                '">' +
                icon("pencil") +
                "Edit dates or details</button>"
              : "") +
            "</div></div></article>",
        )
        .join("") +
      "</div>",
  );
  if (admin) {
    $("add-to-item").onclick = () => openUpload(item.id);
    $("edit-item").onclick = () => editItem(item, active);
    $("update-progress").onclick = () =>
      editProgress(item, () => openItem(item.id));
    document.querySelectorAll("[data-edit]").forEach(
      (b) =>
        (b.onclick = () =>
          editItem(
            item,
            item.certificates.find((c) => c.id === b.dataset.edit),
          )),
    );
  }
  document.querySelectorAll("[data-view]").forEach(
    (b) =>
      (b.onclick = () =>
        viewPdf(
          item,
          item.certificates.find((c) => c.id === b.dataset.view),
        )),
  );
}
function editItem(item, cert) {
  const isCurrent = item.currentId === cert.id;
  dialog(
    "Edit item and certificate",
    cert.fileName,
    '<form id="edit-form"><div class="form-grid">' +
      fieldsMarkup(item) +
      dateMarkup(cert) +
      '</div><p class="note">A blank due date displays as “No due date”.</p><label class="check-line section-line"><input id="make-current" type="checkbox" ' +
      (isCurrent ? "checked disabled" : "") +
      ">Use as the current certificate</label>" +
      '<p class="message" id="edit-message" role="status" hidden></p><div class="form-actions"><button type="button" class="secondary" id="go-back">Back</button><button class="primary" id="edit-save">Save changes</button></div></form>',
  );
  bindFields(item);
  $("go-back").onclick = () => openItem(item.id);
  $("edit-form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      btn = $("edit-save");
    btn.disabled = true;
    modalBusy(true);
    $("go-back").disabled = true;
    try {
      checkDates();
      const result = await saveRecord({
        action: "edit",
        itemId: item.id,
        certificateId: cert.id,
        version: item.version,
        fields: readFields(),
        dates: readDates(),
        makeCurrent: $("make-current").checked,
      });
      if (state.account && form.isConnected) {
        applySaved(result);
        openItem(item.id);
      }
    } catch (err) {
      message("edit-message", err.message, true);
      if (err.status === 409)
        document.dispatchEvent(new Event("reload-register"));
    } finally {
      btn.disabled = false;
      modalBusy(false);
      if ($("go-back")) $("go-back").disabled = false;
    }
  };
}
async function viewPdf(item, c) {
  dialog(
    "Certificate",
    c.fileName,
    '<div class="viewer"><p class="message" role="status" id="pdf-message">Opening PDF…</p><div id="pdf-view"></div><div class="form-actions"><button class="secondary" id="pdf-back">' +
      icon("arrow-left") +
      "Back to item</button></div></div>",
  );
  const view = $("pdf-view");
  $("pdf-back").onclick = () => openItem(item.id);
  try {
    const parts = [];
    for (let part = 0; part < c.partCount; part++) {
      const q = new URLSearchParams({ item: item.id, certificate: c.id, part });
      const response = await request("/api/pdf-part?" + q);
      parts.push(await response.arrayBuffer());
      if (!view.isConnected || !$("modal").open || !state.account) return;
    }
    const pdf = new Blob(parts, { type: "application/pdf" });
    if (pdf.size !== c.size)
      throw new Error(
        "The PDF could not be loaded in full. Try opening it again.",
      );
    const href = pdfUrl(pdf);
    view.innerHTML =
      '<div class="doc-actions"><a class="action-link" target="_blank" rel="noopener noreferrer" href="' +
      esc(href) +
      '">' +
      icon("external-link") +
      'Open in new tab</a><a class="action-link" download="' +
      esc(c.fileName) +
      '" href="' +
      esc(href) +
      '">' +
      icon("download") +
      'Download PDF</a></div><iframe title="Calibration certificate" src="' +
      esc(href) +
      '"></iframe>';
    message("pdf-message", "");
    icons();
  } catch (err) {
    if (view.isConnected) message("pdf-message", err.message, true);
  }
}
