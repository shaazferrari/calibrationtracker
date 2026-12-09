import test from "node:test";
import assert from "node:assert/strict";
import {
  AREAS,
  CATEGORIES,
  SENSOR,
  suggestFromFilename,
  status,
  today,
  assignment,
  recommendCurrent,
} from "../src/model.mjs";

test("Labelled dates, common separators and all five categories", () => {
  const file = suggestFromFilename(
    "Digital Density Meter DD-2_Done_15-04-2026_Due_15-04-2027.pdf",
  );
  assert.deepEqual(
    [file.name, file.category, file.done, file.due],
    ["Digital Density Meter DD-2", CATEGORIES[0], "2026-04-15", "2027-04-15"],
  );
  for (const [i, label] of [
    "Digital Density Meter",
    "EMCEE 1152",
    "Emcee 1153",
    "Master Meter",
    "AFGUARD sensor",
  ].entries())
    assert.equal(
      suggestFromFilename(label + " - Due 2027-04-15.pdf").category,
      CATEGORIES[i],
    );
  assert.equal(
    suggestFromFilename("Meter (15 Apr 2027 Due).pdf").due,
    "2027-04-15",
  );
  assert.equal(
    suggestFromFilename("Meter Valid Until April 15, 2027.pdf").due,
    "2027-04-15",
  );
  assert.equal(
    suggestFromFilename("EMCEE1152_A-20.pdf").category,
    CATEGORIES[1],
  );
  assert.equal(file.serial, "");
  assert.equal(
    suggestFromFilename("Master Meter SN MM-302 Done 15 Apr 2026.pdf").serial,
    "MM-302",
  );
  const suffix = suggestFromFilename(
    "Master Meter 15 Apr 2026 (done) - 15 Apr 2027 (due).pdf",
  );
  assert.deepEqual([suffix.done, suffix.due], ["2026-04-15", "2027-04-15"]);
});
test("Unlabelled, conflicting, incomplete and ambiguous dates remain for review", () => {
  for (const name of [
    "Meter 15 Apr 2027",
    "Meter 04-05-2027",
    "Meter Due 31-02-2027",
    "Meter Due 04-05-2027",
    "Meter due 2027-06-01 due 2027-07-01",
    "Meter 04-2027",
  ]) {
    const row = suggestFromFilename(name + ".pdf");
    assert.equal(row.done, "");
    assert.equal(row.due, "");
  }
  assert.deepEqual(
    suggestFromFilename("Meter Due 04-05-2027.pdf").hints[0].choices,
    ["2027-05-04", "2027-04-05"],
  );
  assert.equal(suggestFromFilename("Meter Done 17 Apr 2025.pdf").due, "");
});
test("Maldives dates and the 30-day window use whole calendar days", () => {
  assert.equal(today(new Date("2026-12-01T19:00:00Z")), "2026-12-02");
  assert.equal(status("2026-12-01", "2026-12-02"), "overdue");
  assert.equal(status("2026-12-02", "2026-12-02"), "soon");
  assert.equal(status("2027-01-01", "2026-12-02"), "soon");
  assert.equal(status("2027-01-02", "2026-12-02"), "current");
  assert.equal(status("", "2026-12-02"), "unknown");
});
test("Older and undated certificates default to history", () => {
  const old = { done: "2025-03-10", due: "2026-03-10" },
    current = { done: "2026-03-10", due: "2027-03-10" };
  assert.equal(recommendCurrent(current, old), false);
  assert.equal(recommendCurrent(old, current), true);
  assert.equal(recommendCurrent(current, { done: "", due: "" }), false);
  assert.equal(recommendCurrent(null, old), true);
});
test("Built-in assignments identify retention, installed refuellers and selected areas", () => {
  assert.equal(
    assignment({ category: SENSOR, placement: "retention", installedOn: "" }),
    "In retention",
  );
  assert.equal(
    assignment({
      category: SENSOR,
      placement: "installed",
      installedOn: "RF-02",
    }),
    "Installed on RF-02",
  );
  assert.equal(
    assignment({ category: CATEGORIES[0], areas: AREAS.slice(0, 2) }),
    "Old Fuel Farm · New Fuel Farm",
  );
});

test("Category intervals clamp month ends and warning periods include their boundary", async () => {
  const { suggestedDue } = await import("../src/model.mjs");
  assert.equal(
    suggestedDue("2026-01-31", { value: 1, unit: "months" }),
    "2026-02-28",
  );
  assert.equal(
    suggestedDue("2028-01-31", { value: 1, unit: "months" }),
    "2028-02-29",
  );
  assert.equal(
    suggestedDue("2028-02-29", { value: 1, unit: "years" }),
    "2029-02-28",
  );
  assert.equal(
    suggestedDue("2026-12-31", { value: 2, unit: "days" }),
    "2027-01-02",
  );
  assert.equal(suggestedDue("", { value: 6, unit: "months" }), "");
  assert.equal(suggestedDue("2026-01-01", null), "");
  assert.equal(status("2027-01-01", "2026-12-01", 31), "soon");
  assert.equal(status("2027-01-01", "2026-12-01", 30), "current");
  assert.equal(status("2026-12-01", "2026-12-01", 0), "soon");
  assert.equal(status("2026-12-02", "2026-12-01", 0), "current");
});
