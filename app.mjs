import { $, icons, message, dialog, modalBusy, state } from "./ui.mjs";
import { reload, wipe } from "./register-view.mjs";
import { openStaff } from "./staff.mjs";
let mode = "login";
async function access(path, data) {
  const res = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    ...(data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(
      body.error ||
        (res.status === 429
          ? "Too many sign-in attempts. Please try again later."
          : "The tracker is unavailable. Please try again."),
    );
  return body;
}
function showAuth(next = "login", notice = "", isError = false) {
  wipe();
  mode = next;
  const first = next === "first";
  $("access-title").textContent = first ? "Choose your password" : "Sign in";
  $("access-intro").textContent = first
    ? "Set a personal password of 10 to 128 characters to activate your access."
    : "Use your staff record card number and password.";
  $("login-submit").querySelector("span").textContent = first
    ? "Save password"
    : "Sign in";
  $("rc-line").hidden = first;
  $("record-card").disabled = first;
  $("record-card").required = !first;
  $("pass-label").textContent = first ? "New password" : "Password";
  $("password").autocomplete = first ? "new-password" : "current-password";
  $("password").minLength = first ? 10 : 1;
  $("password").maxLength = 128;
  $("password").value = "";
  $("repeat-line").hidden = !first;
  $("repeat-password").minLength = first ? 10 : 1;
  $("repeat-password").maxLength = 128;
  $("repeat-password").disabled = !first;
  $("repeat-password").required = first;
  $("repeat-password").value = "";
  $("auth-switch").textContent = first ? "Sign out" : "Forgot your password?";
  message("login-status", notice, isError);
  icons();
}
async function signOut() {
  await access("/api/session", { action: "logout" });
  showAuth();
}
$("auth-switch").onclick = async () => {
  if (mode === "first") {
    try {
      await signOut();
    } catch (err) {
      message("login-status", err.message, true);
    }
    return;
  }
  message(
    "login-status",
    "Contact Fuel Services Quality Control with your record card number. The register administrator can issue a fresh temporary password.",
  );
};
$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("login-submit");
  btn.disabled = true;
  message("login-status", "");
  try {
    const pw = $("password").value;
    if (mode === "first" && pw !== $("repeat-password").value)
      throw new Error("The two passwords do not match.");
    const { account } =
      mode === "first"
        ? await access("/api/session", { action: "password", newPassword: pw })
        : await access("/api/login", {
            recordCard: $("record-card").value,
            password: pw,
          });
    $("password").value = "";
    $("repeat-password").value = "";
    if (account.mustChange) showAuth("first");
    else await reload();
  } catch (err) {
    message("login-status", err.message, true);
  } finally {
    btn.disabled = false;
  }
};
$("signout").onclick = async () => {
  $("signout").disabled = true;
  try {
    await signOut();
  } catch (err) {
    message("notice", err.message, true);
  } finally {
    $("signout").disabled = false;
  }
};
$("manage-staff").onclick = openStaff;
$("change-pass").onclick = () => {
  dialog(
    "Change password",
    state.account?.recordCard || "",
    ' <form id="password-form"><div class="form-grid"><label class="span-all">Current password<input type="password" id="old-password" autocomplete="current-password" required maxlength="128"></label><label>New password<input type="password" id="new-password" autocomplete="new-password" minlength="10" maxlength="128" required></label><label>Confirm new password<input type="password" id="again-password" autocomplete="new-password" minlength="10" required maxlength="128"></label></div><p class="note">Use 10 to 128 characters. Saving signs out your other sessions.</p><p id="password-msg" class="message" hidden role="status"></p><div class="form-actions"><button class="primary" id="save-password">Save password</button></div></form>',
  );
  $("password-form").onsubmit = async (e) => {
    e.preventDefault();
    const b = $("save-password");
    b.disabled = true;
    modalBusy(true);
    try {
      const pw = $("new-password").value;
      if (pw !== $("again-password").value)
        throw new Error("The two passwords do not match.");
      await access("/api/session", {
        action: "password",
        oldPassword: $("old-password").value,
        newPassword: pw,
      });
      $("modal").close();
      message("notice", "Your password has been updated.");
    } catch (err) {
      message("password-msg", err.message, true);
    } finally {
      b.disabled = false;
      modalBusy(false);
    }
  };
};
document.addEventListener("access-lost", (e) =>
  showAuth("login", e.detail, true),
);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
async function start() {
  icons();
  try {
    const { account } = await access("/api/session");
    if (!account) showAuth();
    else if (account.mustChange) showAuth("first");
    else await reload();
  } catch (err) {
    showAuth("login", err.message, true);
  }
}
start();
