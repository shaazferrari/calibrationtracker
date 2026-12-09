import { $, esc, icon, state, dialog, message, modalBusy, request } from "./ui.mjs";

async function send(data) {
  const reply = await request("/api/staff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return reply.json();
}
function emailDetails(result) {
  const { staff, temporaryPassword, expiresAt } = result;
  const expiry = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    year: "numeric",
    timeZone: "Indian/Maldives",
  }).format(new Date(expiresAt));
  const text = [
    "Dear " + (staff.name || "colleague") + ",",
    "",
    "You have read-only access to the MACL equipment calibration register.",
    "",
    "Open " + location.origin + "/",
    "Record card number  " + staff.recordCard,
    "Temporary password  " + temporaryPassword,
    "",
    "Please sign in by " + expiry + " MVT and choose your own password.",
    "",
    "Best regards,",
    "Fuel Services · Quality Control",
  ]
    .join("\n")
    .replace(/\n\n\n/, "\n\n");
  dialog(
    "Staff access details",
    staff.recordCard,
    '<p class="sub">Copy these details into your individual email. The temporary password is shown once.</p><label class="section-line">Email text<textarea readonly class="email-copy" id="email-text"></textarea></label><p class="message" id="staff-msg" hidden role="status"></p><div class="form-actions"><button class="secondary" id="back-staff">Staff list</button><button class="primary" id="copy-email">Copy email text</button></div>',
  );
  $("email-text").value = text;
  $("back-staff").onclick = openStaff;
  $("copy-email").onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      message("staff-msg", "Email text copied.");
    } catch {
      $("email-text").focus();
      $("email-text").select();
      message("staff-msg", "The email text is selected. Use Copy to copy it.");
    }
  };
}
function confirmChange(account, action) {
  const labels = {
    reset: "Reset password",
    suspend: "Suspend access",
    reactivate: "Reactivate access",
  };
  const descriptions = {
    reset: "This signs the staff member out and issues a new temporary password for your email.",
    suspend:
      "This signs the staff member out and closes access to the register and PDFs. You can reactivate the account later.",
    reactivate:
      "This restores read-only access and issues a new temporary password for your email.",
  };
  dialog(
    labels[action],
    account.recordCard + (account.name ? " · " + account.name : ""),
    "<p>" +
      descriptions[action] +
      '</p><p class="message" id="staff-msg" hidden role="status"></p><div class="form-actions"><button class="secondary" id="staff-back">Back</button><button class="primary" id="staff-confirm">' +
      labels[action] +
      "</button></div>",
  );
  $("staff-back").onclick = openStaff;
  $("staff-confirm").onclick = async () => {
    const b = $("staff-confirm");
    b.disabled = true;
    $("staff-back").disabled = true;
    modalBusy(true);
    try {
      const result = await send({
        action,
        recordCard: account.recordCard,
        revision: account.revision,
      });
      if (!state.account) return;
      if (result.temporaryPassword) emailDetails(result);
      else await openStaff();
    } catch (err) {
      message("staff-msg", err.message, true);
    } finally {
      modalBusy(false);
      b.disabled = false;
      if ($("staff-back")) $("staff-back").disabled = false;
    }
  };
}
export async function openStaff() {
  if (!state.account?.canManage) return;
  dialog(
    "Staff access",
    "Add viewers by record card number. You send each person their access details.",
    '<form id="staff-form" class="staff-form"><div class="form-grid"><label>Record card number<input id="new-rc" type="text" placeholder="e.g. A-1234" required maxlength="24" autocomplete="off"></label><label>Staff name<input id="new-name" placeholder="Optional" maxlength="100" autocomplete="off"></label></div>' +
      '<div class="form-actions"><button class="primary" id="new-staff">' +
      icon("plus") +
      'Add viewer</button></div></form><p class="message" role="status" id="staff-msg" hidden></p><h3 class="section-line">Staff accounts</h3><ul class="staff-list" id="staff-list"><li>Loading…</li></ul>',
  );
  const form = $("staff-form"),
    list = $("staff-list");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = $("new-staff");
    b.disabled = true;
    modalBusy(true);
    try {
      const result = await send({
        action: "create",
        recordCard: $("new-rc").value,
        name: $("new-name").value,
      });
      if (form.isConnected && state.account) emailDetails(result);
    } catch (err) {
      message("staff-msg", err.message, true);
    } finally {
      b.disabled = false;
      modalBusy(false);
    }
  };
  try {
    const { staff } = await (await request("/api/staff")).json();
    if (!list.isConnected || !state.account) return;
    list.innerHTML = staff
      .map(
        (u, i) =>
          '<li><div><span class="staff-name">' +
          esc(u.recordCard) +
          (u.name ? " · " + esc(u.name) : "") +
          '</span><span class="small">' +
          (u.owner
            ? "Administrator"
            : !u.enabled
              ? "Suspended"
              : u.mustChange
                ? "Viewer · First sign-in pending"
                : "Viewer") +
          "</span></div>" +
          (!u.owner
            ? '<div class="doc-actions">' +
              (u.enabled
                ? '<button class="action-link" data-action="reset" data-index="' +
                  i +
                  '">Reset password</button><button class="action-link" data-action="suspend" data-index="' +
                  i +
                  '">Suspend</button>'
                : '<button class="action-link" data-action="reactivate" data-index="' +
                  i +
                  '">Reactivate</button>') +
              "</div>"
            : "") +
          "</li>",
      )
      .join("");
    list
      .querySelectorAll("[data-action]")
      .forEach(
        (b) => (b.onclick = () => confirmChange(staff[Number(b.dataset.index)], b.dataset.action)),
      );
  } catch (err) {
    if (list.isConnected) {
      list.replaceChildren();
      message("staff-msg", err.message, true);
    }
  }
}
