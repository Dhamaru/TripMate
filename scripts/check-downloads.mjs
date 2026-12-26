// The download page must hand out the newest apps, and the Windows app updates itself
// from latest.json. Fails the build when the files and latest.json disagree.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";

const KEY_PREFIX = Buffer.from("302a300506032b6570032100", "hex"); // a raw Ed25519 key, as SPKI
const packed = (b64) =>
  Buffer.from(Buffer.from(b64, "base64").toString("utf8").split("\n")[1] ?? "", "base64");

/** Does the Windows app's updater accept this installer? */
function signedBy(pubkey, signature, file) {
  const key = crypto.createPublicKey({
    key: Buffer.concat([KEY_PREFIX, packed(pubkey).subarray(10)]),
    format: "der",
    type: "spki",
  });
  const hash = crypto.createHash("blake2b512").update(file).digest();
  return crypto.verify(null, hash, key, packed(signature).subarray(10));
}

const newer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0;

/** What's wrong with a download folder, in words. Empty when it's fine. */
export function problems(dir, pubkey) {
  const wrong = [];
  const read = (name) => {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return fs.readFileSync(file);
    wrong.push(`${name} is missing`);
  };
  const latest = JSON.parse(read("latest.json")?.toString("utf8") ?? "{}");

  const windows = latest.platforms?.["windows-x86_64"] ?? {};
  const name = `TripMate_${latest.version}_x64-setup.exe`;
  if (!windows.url?.endsWith(`/download/${name}`))
    wrong.push(`latest.json is version ${latest.version} but points to ${windows.url}`);
  const installer = read(name);
  const button = read("TripMate-Setup.exe");
  if (installer && button && !installer.equals(button))
    wrong.push(`TripMate-Setup.exe isn't ${name}, so the page would hand out another version`);
  let ok = false;
  try {
    ok = !!installer && signedBy(pubkey, windows.signature, installer);
  } catch {
    // An unreadable signature is a wrong one.
  }
  if (installer && !ok) wrong.push(`${name} doesn't match its signature in latest.json`);
  for (const file of fs.readdirSync(dir)) {
    const version = file.match(/^TripMate_(.+)_x64-setup\.exe$/)?.[1];
    if (version && newer(version, latest.version ?? ""))
      wrong.push(`${file} is newer than latest.json (${latest.version})`);
  }

  // The page leads with the Windows version, so Android may be behind it but not ahead.
  if (!latest.android?.version || newer(latest.android.version, latest.version ?? ""))
    wrong.push(`Android is ${latest.android?.version} but Windows is ${latest.version}`);
  if (!latest.notes || Number.isNaN(Date.parse(latest.pub_date)))
    wrong.push("latest.json needs notes and a release date for the download page");
  const apk = read("TripMate.apk");
  const sha256 = apk && crypto.createHash("sha256").update(apk).digest("hex");
  if (apk && latest.android?.sha256 !== sha256)
    wrong.push(`TripMate.apk isn't the one in latest.json (version ${latest.android?.version})`);
  return wrong;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const conf = JSON.parse(fs.readFileSync("desktop/tauri.conf.json", "utf8"));
  const wrong = problems("client/public/download", conf.plugins.updater.pubkey);
  if (wrong.length) {
    console.error(`Downloads don't agree with latest.json:\n- ${wrong.join("\n- ")}`);
    process.exit(1);
  }
}
