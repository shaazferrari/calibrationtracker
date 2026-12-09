import {
  createIcons,
  Gauge,
  LogOut,
  RefreshCw,
  FileUp,
  Search,
  X,
  LockKeyhole,
  ArrowRight,
  Files,
  Clock3,
  CircleAlert,
  CalendarX2,
  FolderOpen,
  FileText,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  MapPin,
  Truck,
  Archive,
  ArrowLeft,
  ChevronRight,
} from "lucide";
const iconSet = {
  Gauge,
  LogOut,
  RefreshCw,
  FileUp,
  Search,
  X,
  LockKeyhole,
  ArrowRight,
  Files,
  Clock3,
  CircleAlert,
  CalendarX2,
  FolderOpen,
  FileText,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  MapPin,
  Truck,
  Archive,
  ArrowLeft,
  ChevronRight,
};
export const icons = () =>
  createIcons({ icons: iconSet, attrs: { "aria-hidden": "true" } });
export const icon = (name) => '<i data-lucide="' + name + '"></i>';
export const $ = (id) => document.getElementById(id);
export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const option = (value, label, selected = "") =>
  '<option value="' +
  esc(value) +
  '"' +
  (value === selected ? " selected" : "") +
  ">" +
  esc(label) +
  "</option>";
export const htmlOptions = (values, selected = "") =>
  values.map((v) => option(v, v, selected)).join("");
export const formatSize = (bytes) =>
  bytes < 1048576
    ? Math.max(1, Math.round(bytes / 1024)) + " KB"
    : (bytes / 1048576).toFixed(1) + " MB";
export function message(id, value = "", isError = false) {
  const el = $(id);
  if (!el) return;
  el.textContent = value;
  el.hidden = !value;
  el.classList.toggle("error", isError);
}
let busy = false,
  objectUrl = "";
export function modalBusy(value) {
  busy = value;
  $("close-modal").disabled = value;
}
export function clearPdf() {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = "";
}
export function pdfUrl(blob) {
  clearPdf();
  objectUrl = URL.createObjectURL(blob);
  return objectUrl;
}
export function dialog(title, subtitle, html) {
  clearPdf();
  modalBusy(false);
  $("modal-title").textContent = title;
  $("modal-sub").textContent = subtitle;
  $("modal-sub").hidden = !subtitle;
  $("modal-body").innerHTML = html;
  if (!$("modal").open) $("modal").showModal();
  $("modal").scrollTop = 0;
  icons();
}
$("modal").addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
$("close-modal").onclick = () => {
  if (!busy) $("modal").close();
};
$("modal").addEventListener("close", () => {
  clearPdf();
  $("modal-body").replaceChildren();
  modalBusy(false);
});
export const state = {
  items: [],
  categories: [],
  account: null,
  updatedAt: null,
};
export function applySaved(result) {
  state.items = state.items
    .filter((i) => i.id !== result.item.id)
    .concat(result.item);
  state.updatedAt = result.updatedAt;
  document.dispatchEvent(new Event("register-changed"));
}
export async function request(path, options = {}) {
  const response = await fetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    ...options,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const err = new Error(
      body.error || "The request could not be completed. Please try again.",
    );
    err.status = response.status;
    if (
      response.status === 401 ||
      (response.status === 403 && (!options.method || options.method === "GET"))
    )
      document.dispatchEvent(
        new CustomEvent("access-lost", { detail: err.message }),
      );
    throw err;
  }
  return response;
}
export async function saveRecord(data) {
  const res = await request("/api/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.json();
}
