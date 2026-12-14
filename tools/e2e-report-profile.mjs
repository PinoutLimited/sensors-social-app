#!/usr/bin/env node
/**
 * End-to-end check of reporting a sensor profile (issue #47), recorded as a video.
 *
 * Needs a RoSeMAN with the moderation API (PinoutLimited/RoSeMAN#83, #84) and a test profile on
 * SENSOR, plus Chrome. The app's www/ is served as is, except that the profile API points to that
 * RoSeMAN; readings still come from the public RoSeMAN.
 *
 *   node tools/e2e-report-profile.mjs --api http://127.0.0.1:3100/api/ --sensor <id> \
 *     --moderate "node /path/to/roseman/dist/scripts/moderate.js" --out report.mp4
 *
 * The user's side, as on an iPhone: open the sensor → the owner's photos → Report a photo →
 * reason → Send → "Thanks…" and the profile is hidden on this phone. Then the moderator's side:
 * the report is listed as open, `hide` takes the profile down, and a fresh phone sees
 * "removed after a report". Hide on this phone and Show are checked on the way. Exit code 0 only
 * if every step passed.
 */
import { spawn, execSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const API = args.api || "http://127.0.0.1:3100/api/";
const SENSOR = args.sensor || "4CaBSJ3yehGfdZLjvjuh5a9yCEwQp1Vsun23MVNRMpUMG8FG";
const OUT = resolve(args.out || "report-profile.mp4");
const MODERATE = args.moderate;
const CHROME = args.chrome || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WWW = join(dirname(fileURLToPath(import.meta.url)), "..", "www");
const W = 430, H = 932; // iPhone 6.9" in CSS px

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".ttf": "font/ttf", ".json": "application/json" };
const server = createServer((q, r) => {
  const path = decodeURIComponent(new URL(q.url, "http://x").pathname);
  const file = join(WWW, path === "/" ? "index.html" : path);
  if (!file.startsWith(WWW)) return r.writeHead(403).end();
  try {
    let body = readFileSync(file);
    if (path === "/app.js") body = body.toString().replace("const PROFILE_API = `${API}api/`;", `const PROFILE_API = ${JSON.stringify(API)};`);
    r.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
  } catch { r.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

const profileDir = mkdtempSync(join(tmpdir(), "ss-e2e-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profileDir}`, "--no-first-run", "--hide-scrollbars", `--window-size=${W},${H}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((ok, no) => {
  let err = "";
  chrome.stderr.on("data", (d) => { err += d; const m = err.match(/ws:\/\/\S+/); if (m) ok(m[0]); });
  setTimeout(() => no(new Error("Chrome did not start")), 15000);
});
const port = new URL(wsUrl).port;
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok) => (ws.onopen = ok));
let seq = 0;
const pending = new Map(), listeners = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const [ok, no] = pending.get(m.id); pending.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
  else if (m.method) listeners.forEach((f) => f(m));
};
const cdp = (method, params = {}) => new Promise((ok, no) => { const id = ++seq; pending.set(id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (expr, what, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await js(expr)) return; await pause(150); }
  throw new Error(`timed out: ${what}`);
};

// video: CDP screencast frames → ffmpeg, at the frames' own timing
const frameDir = join(profileDir, "frames");
mkdirSync(frameDir);
const frames = [];
listeners.push((m) => {
  if (m.method !== "Page.screencastFrame") return;
  const f = join(frameDir, `${String(frames.length).padStart(5, "0")}.jpg`);
  writeFileSync(f, Buffer.from(m.params.data, "base64"));
  frames.push([f, m.params.metadata.timestamp]);
  cdp("Page.screencastFrameAck", { sessionId: m.params.sessionId });
});

const steps = [];
const step = async (name, fn) => {
  try { await fn(); steps.push(["ok", name]); console.log(`ok   ${name}`); }
  catch (e) { steps.push(["FAIL", name]); console.log(`FAIL ${name}: ${e.message}`); throw e; }
};
/** A tap the viewer can see: a ring where the finger lands, then the element's click. */
const tap = async (sel) => {
  await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error("no ${sel.replace(/"/g, "")}");
    el.scrollIntoView({ block: "center", behavior: "instant" }); const r = el.getBoundingClientRect();
    const d = document.createElement("div"); d.className = "e2e-tap"; d.style.left = (r.left + r.width / 2 - 22) + "px"; d.style.top = (r.top + r.height / 2 - 22) + "px";
    document.body.appendChild(d); setTimeout(() => d.remove(), 700); })()`);
  await pause(350);
  await js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  await pause(700);
};
const type = async (sel, text) => {
  await js(`document.querySelector(${JSON.stringify(sel)}).focus()`);
  for (const ch of text) { await cdp("Input.insertText", { text: ch }); await pause(35); }
  await pause(400);
};
const moderate = (cmd) => execSync(`${MODERATE} ${cmd}`, { encoding: "utf8" });
const apiProfile = async () => (await (await fetch(`${API}v2/profile/${SENSOR}`)).json()).result;
const tapCss = `.e2e-tap{position:fixed;width:44px;height:44px;border-radius:22px;background:rgba(0,78,196,.25);border:2px solid rgba(0,78,196,.7);z-index:99999;pointer-events:none;animation:e2e .7s ease-out forwards}@keyframes e2e{from{transform:scale(.5);opacity:1}to{transform:scale(1.3);opacity:0}}`;
const open = async (fresh) => {
  if (fresh) await js("localStorage.clear()");
  await cdp("Page.navigate", { url: `${ORIGIN}/#/s/${SENSOR}` });
  await until("document.readyState === 'complete' && !!document.querySelector('#profile')", "sensor screen");
  await js(`document.head.insertAdjacentHTML("beforeend", "<style>${tapCss}</style>")`);
};

let failed = false;
try {
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Page.navigate", { url: ORIGIN });
  await pause(500);
  await open(true);
  await cdp("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 });

  await step("the owner's photos and words show on the sensor screen", async () => {
    await until("document.querySelectorAll('#profile .ph-thumb img').length === 2 && [...document.querySelectorAll('#profile .ph-thumb img')].every(i => i.complete && i.naturalWidth > 0)", "profile photos");
    await js(`document.querySelector("#profile").scrollIntoView({ block: "center", behavior: "smooth" })`);
    await pause(1500);
  });
  await step("Hide on this phone, then Show", async () => {
    await tap("#phide");
    await tap("#ph-one");
    await until(`document.querySelector("#profile").textContent.includes("Profile hidden on this phone")`, "hidden note");
    await pause(800);
    await tap("#pshow");
    await until("document.querySelectorAll('#profile .ph-thumb').length === 2", "profile back");
  });
  await step("Report one photo with a reason and a comment", async () => {
    await tap("#profile .ph-thumb[data-i='1']");
    await pause(800);
    await tap("#preport");
    await until("!!document.querySelector('#prf')", "report form");
    if ((await js(`document.querySelector("#pwhat").value`)) !== (await apiProfile()).images[1]) throw new Error("the open photo is not preselected");
    await tap("#psend");
    await until(`document.querySelector("#pmsg").textContent.includes("Choose what is wrong")`, "reason is required");
    await tap("#prf input[value='personal']");
    await type("#pwhy", "The house number is readable");
    await tap("#psend");
    await until(`document.querySelector("#profile").textContent.includes("Thanks for the report")`, "thanks");
    await pause(2500);
  });
  await step("the report reached the moderators: listed as open", async () => {
    const out = moderate("reports");
    if (!/personal\s+\S+\s+photo bafk\S+\s+"The house number is readable"\s+OPEN/.test(out)) throw new Error(out);
  });
  await step("the moderator hides the profile; a fresh phone sees it removed", async () => {
    const out = moderate(`hide ${SENSOR} e2e`);
    if (!/1 report\(s\) resolved/.test(out)) throw new Error(out);
    const p = await apiProfile();
    if (!p.hidden || p.images.length) throw new Error(JSON.stringify(p));
    await open(true);
    await until(`document.querySelector("#profile").textContent.includes("removed after a report")`, "removed note");
    await js(`document.querySelector("#profile").scrollIntoView({ block: "center", behavior: "smooth" })`);
    await pause(2500);
  });
} catch {
  failed = true;
} finally {
  await cdp("Page.stopScreencast").catch(() => {});
  if (MODERATE) try { moderate(`unhide ${SENSOR}`); } catch {}
  ws.close(); chrome.kill(); server.close();
}

if (frames.length) {
  const list = join(profileDir, "frames.txt");
  writeFileSync(list, frames.map(([f, t], i) => `file '${f}'\nduration ${Math.max(0.02, ((frames[i + 1]?.[1] ?? t + 1.5) - t)).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1)[0]}'\n`);
  execSync(`ffmpeg -y -loglevel error -f concat -safe 0 -i "${list}" -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p" -r 30 -movflags +faststart "${OUT}"`);
  console.log(`video: ${OUT}`);
}
rmSync(profileDir, { recursive: true, force: true });
console.log(steps.map(([s, n]) => `${s} ${n}`).join("\n"));
process.exit(failed || steps.some(([s]) => s !== "ok") ? 1 : 0);
