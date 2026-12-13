import { CATEGORIES, SENSOR, DEFAULT_CATEGORIES } from "./category-rules.mjs";
export { CATEGORIES, SENSOR, AREAS } from "./category-rules.mjs";
export const CHUNK = 2 * 1024 * 1024;
export const MAX_FILE = 32 * 1024 * 1024;
export const STATUS = {
  current: "Current",
  soon: "Due soon",
  overdue: "Overdue",
  unknown: "No due date",
};
// This is the administrator's last recorded work stage. Only the current
// certificate's due date drives the separate due-status calculations.
export const PROGRESS = {
  scheduled: "Scheduled",
  sent: "Sent for calibration",
  awaitingCertificate: "Awaiting certificate",
  calibrated: "Calibrated",
};
export const progressLabel = (key) => PROGRESS[key] ?? "Not recorded";
export const latestProgress = (item) =>
  item.progressHistory?.at(-1) ?? { stage: "", sentOn: "", expectedReturn: "" };
const calendar = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Indian/Maldives",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const display = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export function today(date = new Date()) {
  const p = Object.fromEntries(
    calendar.formatToParts(date).map((v) => [v.type, v.value]),
  );
  return [p.year, p.month, p.day].join("-");
}
export function validDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s;
}
export const showDate = (s) =>
  s && validDate(s) ? display.format(new Date(s + "T00:00:00Z")) : "—";
export function status(due, now = today(), warningDays = 30) {
  if (!due) return "unknown";
  const days = Math.round((Date.parse(due) - Date.parse(now)) / 86400000);
  return days < 0 ? "overdue" : days <= warningDays ? "soon" : "current";
}
export const currentCert = (item) =>
  item.certificates.find((c) => c.id === item.currentId);
export function assignment(
  item,
  rule = DEFAULT_CATEGORIES.find((r) => r.name === item.category),
) {
  const parts = [...(item.areas || [])];
  if (item.placement === "retention") parts.push("In retention");
  if (item.placement === "installed" && item.installedOn)
    parts.push("Installed on " + item.installedOn);
  return (
    parts.join(" · ") ||
    (rule?.areaMode !== "none" && rule?.areas?.length ? "Area unassigned" : "—")
  );
}
export function suggestedDue(done, interval) {
  if (!interval || !validDate(done)) return "";
  const d = new Date(done + "T00:00:00Z");
  if (interval.unit === "days") {
    d.setUTCDate(d.getUTCDate() + interval.value);
  } else {
    // Move to the destination month before clamping the original day to its last day.
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(
      d.getUTCMonth() + interval.value * (interval.unit === "years" ? 12 : 1),
    );
    const last = new Date(d);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    d.setUTCDate(Math.min(day, last.getUTCDate()));
  }
  const result = d.toISOString().split("T")[0];
  return validDate(result) ? result : "";
}
export function recommendCurrent(previous, next) {
  if (!previous) return true;
  if (previous.done && next.done) return next.done > previous.done;
  if (previous.due && next.due) return next.due > previous.due;
  return false;
}

const monthNames = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const monthRx =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const tokenRx = new RegExp(
  "(?<![a-z0-9])(?:\\d{4}[-./ ]\\d{1,2}[-./ ]\\d{1,2}|\\d{1,2}[-./ ]\\d{1,2}[-./ ]\\d{4}|\\d{1,2}(?:st|nd|rd|th)?[ .-]+" +
    monthRx +
    "[ .,-]+\\d{4}|" +
    monthRx +
    "[ .-]+\\d{1,2}(?:st|nd|rd|th)?[ .,-]+\\d{4}|\\d{8})(?![a-z0-9])",
  "gi",
);
const doneWords =
  "(?:done(?:[ -]+(?:on|date))?|calibrated(?:[ -]+on)?|calibration[ -]+(?:done|date)|date[ -]+of[ -]+calibration|last[ -]+calibration)";
const dueWords =
  "(?:next[ -]+(?:calibration(?:[ -]+date)?|due(?:[ -]+date)?)|due(?:[ -]+(?:on|date))?|expiry(?:[ -]+date)?|expires|valid[ -]+until)";
const labelWord = "(?:" + doneWords + "|" + dueWords + ")";
const labelsBefore = new RegExp("\\b(" + labelWord + ")[\\s:()=.,-]*$", "i");
const labelsAfter = new RegExp(
  "^[\\s:()=.,-]*(" + labelWord + ")\\b[\\s)\\].-]*$",
  "i",
);
const groupedSuffix = new RegExp(
  "^[\\s.,-]*[([]\\s*(" + labelWord + ")\\s*[)\\]]",
  "i",
);
const dueLabel = new RegExp("^" + dueWords + "$", "i");
function dateChoices(token) {
  const clean = token.toLowerCase().replace(/(\d)(st|nd|rd|th)/g, "$1");
  let p = clean.split(/[ .,\/-]+/);
  if (p.length === 1 && /^\d{8}$/.test(clean)) {
    p = /^(?:19|20)\d{2}/.test(clean)
      ? [clean.slice(0, 4), clean.slice(4, 6), clean.slice(6)]
      : [clean.slice(0, 2), clean.slice(2, 4), clean.slice(4)];
  }
  const iso = (y, m, d) =>
    [y, String(m).padStart(2, "0"), String(d).padStart(2, "0")].join("-");
  const m = p.findIndex((x) => /^[a-z]/.test(x));
  let choices;
  if (m >= 0)
    choices = [
      iso(p[2], monthNames.indexOf(p[m].slice(0, 3)) + 1, p[m === 0 ? 1 : 0]),
    ];
  else if (p[0].length === 4) choices = [iso(...p)];
  else choices = [iso(p[2], p[1], p[0]), iso(p[2], p[0], p[1])];
  return [...new Set(choices.filter(validDate))];
}
export function suggestFromFilename(filename) {
  const stem = filename
    .replace(/\.pdf$/i, "")
    .replace(/_/g, " ")
    .trim();
  const hits = [...stem.matchAll(tokenRx)];
  const hints = hits.map((hit, i) => {
    let before = stem.slice(
      i ? hits[i - 1].index + hits[i - 1][0].length : 0,
      hit.index,
    );
    if (i) before = before.replace(groupedSuffix, " ");
    const after = stem.slice(hit.index + hit[0].length, hits[i + 1]?.index);
    const prefix = before.match(labelsBefore)?.[1];
    const suffix =
      after.match(groupedSuffix)?.[1] ||
      (i === hits.length - 1 && after.match(labelsAfter)?.[1]);
    const label =
      prefix && suffix && dueLabel.test(prefix) !== dueLabel.test(suffix)
        ? ""
        : prefix || suffix || "";
    return {
      raw: hit[0],
      field: label ? (dueLabel.test(label) ? "due" : "done") : "",
      choices: dateChoices(hit[0]),
    };
  });
  const suggested = (field) => {
    const candidates = hints.filter((h) => h.field === field);
    return candidates.length === 1 && candidates[0].choices.length === 1
      ? candidates[0].choices[0]
      : "";
  };
  const category = /\b(?:emcee[ -]*)?1152\b/i.test(stem)
    ? CATEGORIES[1]
    : /\b(?:emcee[ -]*)?1153\b/i.test(stem)
      ? CATEGORIES[2]
      : /af[ -]?guard|electronic water sensor|\bews\b/i.test(stem)
        ? SENSOR
        : /master[ -]+meter/i.test(stem)
          ? CATEGORIES[3]
          : /density|densitometer|\bdma[ -]?35\b/i.test(stem)
            ? CATEGORIES[0]
            : "";
  const serialCandidate =
    stem.match(
      /\b(?:serial(?:\s+(?:no\.?|number))?|s[\s/-]?n|asset\s+id)[\s:#=-]+([a-z0-9]+(?:[-.][a-z0-9]+)*)/i,
    )?.[1] || "";
  const serial = /\d/.test(serialCandidate) ? serialCandidate : "";
  let name = stem
    .replace(tokenRx, " ")
    .replace(new RegExp("\\b" + labelWord + "\\b", "gi"), " ")
    .replace(/\b(?:calibration\s+)?certificates?\b/gi, " ")
    .replace(/[()[\]]/g, " ")
    .replace(/\s+[-–—]+(?=\s|$)/g, " ")
    .replace(/^[\s,.:–—-]+|[\s,.:–—-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return {
    name: name.slice(0, 120),
    category,
    serial,
    done: suggested("done"),
    due: suggested("due"),
    hints,
  };
}
