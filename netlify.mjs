import { getStore } from "@netlify/blobs";
export const accountStore = () =>
  getStore({ name: "calibration-accounts-v1", consistency: "strong" });
export const registerStore = () =>
  getStore({ name: "equipment-calibration-v1", consistency: "strong" });
export function ownerConfig() {
  return {
    TRACKER_OWNER_RC: process.env.TRACKER_OWNER_RC,
    TRACKER_OWNER_SETUP_PASSWORD: process.env.TRACKER_OWNER_SETUP_PASSWORD,
  };
}
