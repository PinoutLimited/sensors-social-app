/* Sensor profiles are photos and words from owners, public on the map: anyone can report one, and
 * hide it (or every profile of that owner) on their own phone at once (App Store guideline 1.2).
 * Reports go to RoSeMAN (POST v2/profile/<sensor>/report); moderators take content down there.
 * The pure functions here are covered by npm test. */
"use strict";

const REPORT_REASONS = [
  ["sexual", "Sexual content"],
  ["violent", "Violence"],
  ["hate", "Hate or harassment"],
  ["spam", "Spam or ads"],
  ["personal", "Someone’s personal information"],
  ["other", "Something else"],
];
const HIDDEN_KEY = "ss.hiddenProfiles.v1";
const CONTENT_RULES = "https://sensors.social/content-rules/";
/** The owner agreed to the content rules once on this phone. */
const RULES_KEY = "ss.contentRulesAgreed.v1";

/** { sensors: [id], owners: [address] } from storage, tolerant of junk. */
function hiddenStore(raw) {
  const ok = (a) => (Array.isArray(a) ? [...new Set(a.filter((x) => typeof x === "string" && x))] : []);
  return { sensors: ok(raw?.sensors), owners: ok(raw?.owners) };
}

/** True when this phone hides the profile: the sensor itself, or its owner. */
function isProfileHidden(store, sensor, owner) {
  const s = hiddenStore(store);
  return s.sensors.includes(sensor) || (!!owner && s.owners.includes(owner));
}

/** A new store with the sensor (kind "sensor") or the owner (kind "owner") hidden or shown. */
function setProfileHidden(store, kind, key, hidden) {
  const s = hiddenStore(store);
  const list = kind === "owner" ? s.owners : s.sensors;
  const next = hidden ? [...new Set([...list, key])] : list.filter((x) => x !== key);
  return kind === "owner" ? { ...s, owners: next } : { ...s, sensors: next };
}

/** Body of a report: a known reason, the photo's CID or null, a comment of up to 500 characters. */
function reportBody(reason, image, details) {
  if (!REPORT_REASONS.some(([k]) => k === reason)) throw new Error("Choose what is wrong");
  const d = [...String(details || "").trim()].slice(0, 500).join("");
  return { reason, image: image || null, ...(d ? { details: d } : {}) };
}

if (typeof module !== "undefined") module.exports = { REPORT_REASONS, hiddenStore, isProfileHidden, setProfileHidden, reportBody };
