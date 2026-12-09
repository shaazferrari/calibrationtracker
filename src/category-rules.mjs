export const AREAS = [
  "Old Fuel Farm",
  "New Fuel Farm",
  "Into Plane",
  "Seaplane",
];
export const CATEGORIES = [
  "Digital Density Meters",
  "Emcee 1152 Conductivity Meters",
  "Emcee 1153 Conductivity Meters",
  "Master Meters",
  "Refueller AFGUARD Electronic Water Sensors",
];
export const SENSOR = CATEGORIES[4];
export const TYPES = {
  portable: "Portable / general",
  vehicle: "Vehicle item",
  facility: "Facility item",
};
export const MODES = {
  none: "Not tracked",
  optional: "Optional",
  required: "Required",
};
export const USE = { inUse: "In use", notInUse: "Not in use" };
export const useLabel = (key) => USE[key] ?? "Not recorded";
export const INTERVAL_MAX = { days: 36500, months: 1200, years: 100 };
export const normalizedName = (value) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function newCategory(name = "") {
  return {
    name,
    kind: "portable",
    areaMode: "none",
    areas: [],
    installMode: "none",
    allowRetention: false,
    allowedIds: [],
    interval: null,
    warningDays: 30,
    version: 0,
  };
}

export const DEFAULT_CATEGORIES = CATEGORIES.map((name, index) => ({
  ...newCategory(name),
  version: 1,
  ...(index < 3 ? { areaMode: "optional", areas: [...AREAS] } : {}),
  ...(name === SENSOR
    ? { kind: "vehicle", installMode: "required", allowRetention: true }
    : {}),
}));

export function installationLabels(rule) {
  if (rule.kind === "facility")
    return {
      id: "Facility equipment ID",
      installed: "Installed on facility equipment",
      example: "e.g. P-01",
    };
  if (rule.name === SENSOR)
    return {
      id: "Refueller ID",
      installed: "Installed on refueller",
      example: "e.g. RF-02",
    };
  return {
    id: "Vehicle ID",
    installed: "Installed on vehicle",
    example: "e.g. RF-02",
  };
}

export function intervalLabel(interval) {
  if (!interval) return "Certificate dates only";
  const unit =
    interval.value === 1 ? interval.unit.slice(0, -1) : interval.unit;
  return "Every " + interval.value + " " + unit;
}
