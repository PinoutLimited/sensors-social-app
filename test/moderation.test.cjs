const { test } = require("node:test");
const assert = require("node:assert/strict");
const { REPORT_REASONS, REPORT_EMAIL, hiddenStore, isProfileHidden, setProfileHidden, reportBody, reportMailto } = require("../www/moderation.js");

const SENSOR = "4CaBSJ3yehGfdZLjvjuh5a9yCEwQp1Vsun23MVNRMpUMG8FG";
const OWNER = "4DNwgnBok7JMstwVXxL5oTJH5wTHoUXKtbTMYL5a3pCwsCCq";

test("reasons match the server's list", () => {
  assert.deepEqual(REPORT_REASONS.map(([k]) => k), ["sexual", "violent", "hate", "spam", "personal", "other"]);
});

test("hiding a sensor, an owner, and showing again", () => {
  let s = hiddenStore(null);
  assert.equal(isProfileHidden(s, SENSOR, OWNER), false);
  s = setProfileHidden(s, "sensor", SENSOR, true);
  assert.equal(isProfileHidden(s, SENSOR, OWNER), true);
  assert.equal(isProfileHidden(s, "4OtherSensor", OWNER), false);
  s = setProfileHidden(s, "owner", OWNER, true);
  assert.equal(isProfileHidden(s, "4OtherSensor", OWNER), true, "every sensor of a hidden owner");
  s = setProfileHidden(setProfileHidden(s, "owner", OWNER, false), "sensor", SENSOR, false);
  assert.deepEqual(s, { sensors: [], owners: [] });
});

test("a broken store does not break the profile card", () => {
  assert.deepEqual(hiddenStore({ sensors: "x", owners: [1, OWNER, OWNER, null] }), { sensors: [], owners: [OWNER] });
  assert.equal(isProfileHidden("junk", SENSOR, ""), false);
});

test("report body: known reason, photo or whole profile, comment trimmed to 500", () => {
  assert.deepEqual(reportBody("spam", null, "  "), { reason: "spam", image: null });
  assert.deepEqual(reportBody("personal", "bafyB", " my house number "), { reason: "personal", image: "bafyB", details: "my house number" });
  assert.equal(reportBody("other", null, "é".repeat(600)).details.length, 500);
  assert.throws(() => reportBody("boring", null, ""), /Choose what is wrong/);
});

test("when the server is out of reach the same report goes by email", () => {
  const url = new URL(reportMailto(SENSOR, reportBody("personal", "bafyB", "house number")));
  assert.equal(url.protocol + url.pathname, `mailto:${REPORT_EMAIL}`);
  assert.equal(url.searchParams.get("subject"), `Sensor profile report: ${SENSOR}`);
  assert.equal(url.searchParams.get("body"), `Sensor: ${SENSOR}\nReason: Someone’s personal information\nPhoto: bafyB\nComment: house number`);
});
