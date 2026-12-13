import {
  CHUNK,
  MAX_FILE,
  currentCert,
  recommendCurrent,
  showDate,
  suggestFromFilename,
} from "./model.mjs";
import {
  $,
  esc,
  icon,
  icons,
  option,
  state,
  formatSize,
  dialog,
  modalBusy,
  message,
  request,
  applySaved,
  saveRecord,
} from "./ui.mjs";
import {
  fieldsMarkup,
  dateMarkup,
  bindFields,
  readFields,
  readDates,
  checkDates,
} from "./forms.mjs";

export function openUpload(targetId = "") {
  if (!state.account?.canEdit) return;
  const session = { queue: [], index: 0, saved: 0, skipped: 0, targetId };
  dialog(
    "Upload certificates",
    "Choose PDFs from your existing certificate folder.",
    '<div class="drop" id="drop">' +
      icon("folder-open") +
      "<h3>Drop PDF certificates here</h3><p>PDF files up to " +
      formatSize(MAX_FILE) +
      " each. Review each file before saving.</p>" +
      '<div class="actions"><button class="secondary" id="pick-pdfs">Choose PDFs</button><button class="secondary" id="pick-folder">Choose folder</button></div>' +
      '<input hidden id="pdf-files" type="file" accept=".pdf,application/pdf" multiple><input hidden id="pdf-folder" type="file" webkitdirectory multiple></div><p id="pick-message" class="message" hidden role="status"></p>',
  );
  const picked = (files) => {
    const pdfs = [...files].filter((f) => /\.pdf$/i.test(f.name));
    if (!pdfs.length) {
      message(
        "pick-message",
        "No PDFs found. Choose a PDF or a folder containing certificates.",
        true,
      );
      return;
    }
    session.queue = pdfs.map((file) => ({
      file,
      newId: crypto.randomUUID(),
      certificateId: crypto.randomUUID(),
      parts: [],
      suggestion: suggestFromFilename(file.name),
    }));
    review(session);
  };
  $("pick-pdfs").onclick = () => $("pdf-files").click();
  $("pick-folder").onclick = () => $("pdf-folder").click();
  $("pdf-files").onchange = (e) => picked(e.target.files);
  $("pdf-folder").onchange = (e) => picked(e.target.files);
  const drop = $("drop");
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    picked(e.dataTransfer.files);
  };
}
function matchItem(suggestion, items) {
  if (!suggestion.serial) return "";
  const matches = items.filter(
    (i) =>
      i.serial.toLowerCase() === suggestion.serial.toLowerCase() &&
      (!suggestion.category || suggestion.category === i.category),
  );
  return matches.length === 1 ? matches[0].id : "";
}
function hintsHtml(s) {
  const attention = s.hints.filter(
    (h) => !h.field || h.choices.length !== 1 || !s[h.field],
  );
  if (!attention.length) return "";
  return (
    '<div class="hint">' +
    attention
      .map((h) => {
        const fields = h.field ? [h.field] : ["done", "due"];
        return (
          "<p><strong>" +
          esc(h.raw) +
          "</strong> · " +
          (h.choices.length
            ? "Choose the date and its meaning."
            : "Check the certificate and enter the date manually.") +
          '</p><div class="hint-actions">' +
          h.choices
            .flatMap((d) =>
              fields.map(
                (f) =>
                  '<button type="button" data-date="' +
                  esc(d) +
                  '" data-field="' +
                  f +
                  '">' +
                  showDate(d) +
                  " as " +
                  f +
                  "</button>",
              ),
            )
            .join("") +
          "</div>"
        );
      })
      .join("") +
    "</div>"
  );
}
function review(session) {
  if (session.index >= session.queue.length) {
    $("modal").close();
    const text =
      session.saved +
      " certificate" +
      (session.saved === 1 ? "" : "s") +
      " saved" +
      (session.skipped ? " · " + session.skipped + " skipped" : "") +
      ".";
    message("notice", text);
    return;
  }
  const draft = session.queue[session.index],
    { file, suggestion } = draft;
  const target =
    draft.target ?? (session.targetId || matchItem(suggestion, state.items));
  const item = state.items.find((i) => i.id === target);
  const fields = draft.fields ||
    item || {
      name: suggestion.name,
      category: suggestion.category,
      serial: suggestion.serial,
      areas: [],
      placement: "",
      installedOn: "",
    };
  const dates = draft.dates || { done: suggestion.done, due: suggestion.due };
  const previous = item && currentCert(item);
  const makeCurrent = draft.current ?? recommendCurrent(previous, dates);
  const sorted = [...state.items].sort((a, b) => a.name.localeCompare(b.name));
  dialog(
    "Review certificate",
    "File " +
      (session.index + 1) +
      " of " +
      session.queue.length +
      (session.saved ? " · " + session.saved + " saved" : ""),
    '<div class="queue-h"><div class="inline"><span class="file-badge">PDF</span><div><div class="queue-name">' +
      esc(file.name) +
      '</div><div class="queue-step">' +
      formatSize(file.size) +
      '</div></div></div><button id="skip-file" type="button" class="link-btn">Skip file</button></div>' +
      '<form id="upload-form"><div class="form-grid"><label class="span-all">Attach certificate to<select id="target-item">' +
      option("", "New item", target) +
      sorted
        .map((i) =>
          option(
            i.id,
            i.name + (i.serial ? " · " + i.serial : "") + " · " + i.category,
            target,
          ),
        )
        .join("") +
      "</select></label>" +
      fieldsMarkup(fields) +
      '</div><div class="section-line"><div class="split-head"><h3>Calibration dates</h3></div>' +
      hintsHtml(suggestion) +
      '<div class="form-grid">' +
      dateMarkup(dates) +
      '</div><p class="note">Confirm the dates against the PDF. Leave a date blank if it is unknown.</p></div>' +
      (item
        ? '<label class="check-line section-line"><input type="checkbox" id="as-current" ' +
          (makeCurrent ? "checked" : "") +
          '>Use this as the current certificate</label><p class="note">Leave unchecked to file a historical certificate.</p>'
        : "") +
      '<p id="save-progress" role="status" class="message" hidden></p><div class="form-actions"><button type="button" id="see-local" class="secondary">Preview local PDF</button><button class="primary" id="commit" type="submit">' +
      (session.index + 1 < session.queue.length
        ? "Save &amp; next"
        : "Save certificate") +
      "</button></div></form>",
  );
  const form = $("upload-form");
  const updateProgress = bindFields(fields);
  const tooLarge = file.size > MAX_FILE || file.size === 0;
  if (tooLarge) {
    message(
      "save-progress",
      "Choose a PDF between 1 byte and " +
        formatSize(MAX_FILE) +
        ". Skip this file to continue.",
      true,
    );
    $("commit").disabled = true;
  }
  let manualCurrent = draft.current !== undefined;
  function updateCurrent() {
    if ($("as-current") && !manualCurrent)
      $("as-current").checked = recommendCurrent(previous, readDates());
    updateProgress();
  }
  if ($("as-current"))
    $("as-current").onchange = () => {
      manualCurrent = true;
    };
  $("f-done").onchange = updateCurrent;
  $("f-due").onchange = updateCurrent;
  form.querySelectorAll("[data-date]").forEach(
    (b) =>
      (b.onclick = () => {
        const input = $("f-" + b.dataset.field);
        input.value = b.dataset.date;
        input.dispatchEvent(new Event("change"));
      }),
  );
  $("target-item").onchange = (e) => {
    draft.target = e.target.value;
    draft.dates = readDates();
    delete draft.fields;
    delete draft.current;
    review(session);
  };
  $("skip-file").onclick = () => {
    session.skipped++;
    session.index++;
    review(session);
  };
  let previewUrl = "";
  const release = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
  };
  const closePreview = () => {
    release();
    $("modal").removeEventListener("close", closePreview);
  };
  $("modal").addEventListener("close", closePreview, { once: true });
  $("see-local").onclick = () => {
    if (!previewUrl)
      previewUrl = URL.createObjectURL(
        new Blob([file], { type: "application/pdf" }),
      );
    window.open(previewUrl, "_blank", "noopener,noreferrer");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (tooLarge) return;
    const version = item?.version ?? 0,
      fieldsNow = readFields(),
      datesNow = readDates(),
      current = $("as-current")?.checked ?? true;
    const controls = [...form.elements, $("skip-file")];
    const priorDisabled = controls.map((x) => x.disabled);
    try {
      checkDates();
      modalBusy(true);
      controls.forEach((x) => (x.disabled = true));
      const header = await file.slice(0, 1024).text();
      if (!header.includes("%PDF-"))
        throw new Error("This file does not have a PDF header.");
      const count = Math.ceil(file.size / CHUNK);
      for (let part = draft.parts.length; part < count; part++) {
        message(
          "save-progress",
          "Uploading PDF · " + (part + 1) + " of " + count + " parts",
        );
        const response = await request("/api/pdf-part", {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file.slice(part * CHUNK, (part + 1) * CHUNK),
        });
        draft.parts.push((await response.json()).hash);
      }
      message(
        "save-progress",
        "Saving the certificate to the shared register…",
      );
      const result = await saveRecord({
        action: "attach",
        itemId: item?.id || draft.newId,
        certificateId: draft.certificateId,
        version,
        fields: fieldsNow,
        dates: datesNow,
        makeCurrent: current,
        fileName: file.name,
        size: file.size,
        parts: draft.parts,
      });
      if (!state.account || !form.isConnected) return;
      applySaved(result);
      release();
      closePreview();
      session.saved++;
      session.index++;
      review(session);
    } catch (err) {
      message("save-progress", err.message, true);
      if (err.status === 409) {
        document.dispatchEvent(new Event("reload-register"));
        const progress = $("save-progress");
        if (progress) {
          const refresh = document.createElement("button");
          refresh.type = "button";
          refresh.className = "link-btn";
          refresh.textContent = " Review latest item";
          refresh.onclick = async () => {
            try {
              const data = await (await request("/api/register")).json();
              state.items = data.items;
              state.updatedAt = data.updatedAt;
              document.dispatchEvent(new Event("register-changed"));
              draft.target = item?.id || "";
              draft.dates = datesNow;
              delete draft.fields;
              delete draft.current;
              release();
              review(session);
            } catch (error) {
              message("save-progress", error.message, true);
            }
          };
          progress.append(" ", refresh);
        }
      }
    } finally {
      modalBusy(false);
      controls.forEach((x, i) => (x.disabled = priorDisabled[i]));
    }
  };
  icons();
}
