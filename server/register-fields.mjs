import {
  TYPES,
  MODES,
  USE,
  INTERVAL_MAX,
  normalizedName,
} from "../src/category-rules.mjs";
import { Problem, requireValue } from "./http.mjs";
import { PROGRESS, latestProgress, today, validDate } from "../src/model.mjs";

export function recordProgress(item, value, user, now) {
  requireValue(
    value &&
      typeof value.stage === "string" &&
      (value.stage === "" || Object.hasOwn(PROGRESS, value.stage)),
    "Choose a listed calibration stage.",
  );
  const { stage, sentOn = "", expectedReturn = "" } = value;
  requireValue(
    [sentOn, expectedReturn].every((d) => d === "" || validDate(d)) &&
      (stage === "sent" || (!sentOn && !expectedReturn)),
    "Enter valid dispatch and return dates for an item sent for calibration.",
  );
  requireValue(
    !sentOn || sentOn <= today(new Date(now)),
    "The date sent cannot be in the future.",
  );
  requireValue(
    !sentOn || !expectedReturn || sentOn <= expectedReturn,
    "Expected return cannot be before the date sent.",
  );
  const previous = latestProgress(item);
  if (
    previous.stage === stage &&
    previous.sentOn === sentOn &&
    previous.expectedReturn === expectedReturn
  )
    return;
  item.progressHistory ??= [];
  item.progressHistory.push({
    stage,
    sentOn,
    expectedReturn,
    updatedAt: now,
    updatedBy: user.recordCard,
  });
}

export function checkedUseStatus(value, previous) {
  requireValue(
    (value === "" && !previous) ||
      (typeof value === "string" && Object.hasOwn(USE, value)),
    "Choose In use or Not in use.",
  );
  return value;
}

export function field(value, limit, label, required = false) {
  requireValue(typeof value === "string", "Check the " + label + " field.");
  const text = value.trim();
  requireValue(
    (!required || text.length > 0) &&
      text.length <= limit &&
      !/[\u0000-\u001f\u007f]/.test(text),
    "Check the " + label + " field.",
  );
  return text;
}
function list(values, limit, label, upper = false) {
  requireValue(
    Array.isArray(values) && values.length <= limit,
    "Check the list of " + label + ".",
  );
  const seen = new Set(),
    result = [];
  for (const value of values) {
    const entry = field(value, 80, label, true);
    const key = normalizedName(entry);
    if (!seen.has(key)) result.push(upper ? entry.toUpperCase() : entry);
    seen.add(key);
  }
  return result;
}
export function categoryFields(v) {
  requireValue(v && Object.hasOwn(TYPES, v.kind), "Choose an equipment type.");
  const name = field(v.name, 80, "category name", true);
  requireValue(
    Object.hasOwn(MODES, v.areaMode) && Object.hasOwn(MODES, v.installMode),
    "Choose how areas and installations are recorded.",
  );
  requireValue(
    v.kind !== "portable" || v.installMode === "none",
    "Portable equipment supports areas of use.",
  );
  const areas = v.areaMode === "none" ? [] : list(v.areas, 100, "areas");
  requireValue(
    v.areaMode === "none" || areas.length,
    "Enter at least one allowed area.",
  );
  const tracksInstall = v.installMode !== "none";
  requireValue(
    typeof v.allowRetention === "boolean",
    "Choose whether retention is allowed.",
  );
  const allowedIds = tracksInstall
    ? list(v.allowedIds, 250, "installation IDs", true)
    : [];
  const interval = v.interval;
  requireValue(
    interval === null ||
      (interval &&
        Object.hasOwn(INTERVAL_MAX, interval.unit) &&
        Number.isInteger(interval.value) &&
        interval.value >= 1 &&
        interval.value <= INTERVAL_MAX[interval.unit]),
    "Choose a valid calibration interval of up to 100 years.",
  );
  requireValue(
    Number.isInteger(v.warningDays) &&
      v.warningDays >= 0 &&
      v.warningDays <= 36500,
    "Enter an advance warning from 0 to 36500 days.",
  );
  return {
    name,
    kind: v.kind,
    areaMode: v.areaMode,
    areas,
    installMode: v.installMode,
    allowRetention: tracksInstall && v.allowRetention,
    allowedIds,
    interval: interval ? { value: interval.value, unit: interval.unit } : null,
    warningDays: v.warningDays,
  };
}
function assignmentFields(v, rule) {
  const areas = rule.areaMode === "none" ? [] : v.areas;
  requireValue(
    Array.isArray(areas) && areas.every((a) => rule.areas.includes(a)),
    "Choose a listed area of use.",
  );
  requireValue(
    rule.areaMode !== "required" || areas.length,
    "Choose at least one area of use.",
  );
  const placement = rule.installMode === "none" ? "" : v.placement;
  requireValue(
    placement === "" ||
      placement === "installed" ||
      (placement === "retention" && rule.allowRetention),
    "Choose an assignment allowed by this category.",
  );
  requireValue(
    rule.installMode !== "required" || placement,
    "Choose an installation assignment.",
  );
  const installedOn =
    placement === "installed"
      ? field(v.installedOn, 80, "installation ID", true).toUpperCase()
      : "";
  requireValue(
    !installedOn ||
      !rule.allowedIds.length ||
      rule.allowedIds.includes(installedOn),
    "Choose an installation ID allowed by this category.",
  );
  return {
    areas: rule.areas.filter((a) => areas.includes(a)),
    placement,
    installedOn,
  };
}
export function itemFields(v, rule, existing) {
  requireValue(v && rule, "Choose an equipment category.");
  const name = field(v.name, 120, "item name", true),
    serial = field(v.serial, 80, "serial or asset ID");
  // Older open tabs omit useStatus when editing. Preserve the item's recorded value.
  const preserveStatus = existing && !Object.hasOwn(v, "useStatus");
  const useStatus = preserveStatus ? existing.useStatus || "" : v.useStatus;
  requireValue(
    preserveStatus ||
      (typeof useStatus === "string" && Object.hasOwn(USE, useStatus)),
    "Choose In use or Not in use. Refresh the page if this field is missing.",
  );
  return {
    category: rule.name,
    name,
    serial,
    useStatus,
    ...assignmentFields(v, rule),
  };
}
export function checkRuleChange(item, previous, next) {
  try {
    requireValue(
      !item.placement || previous.kind === next.kind,
      "Its installation type would change.",
    );
    const checked = assignmentFields(item, next);
    requireValue(
      (item.areas || []).every((area) => checked.areas.includes(area)) &&
        (item.placement || "") === checked.placement &&
        (item.installedOn || "") === checked.installedOn,
      "Its saved assignment would be removed.",
    );
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    throw new Problem(
      409,
      "The new rules conflict with “" +
        item.name +
        "”. " +
        e.message +
        " Adjust the rule or update that item first.",
    );
  }
}
