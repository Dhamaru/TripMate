import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error a plain script the build runs
import { problems } from "../../scripts/check-downloads.mjs";

const REAL = path.resolve("client/public/download");
const { pubkey } = JSON.parse(fs.readFileSync("desktop/tauri.conf.json", "utf8")).plugins.updater;
const version = JSON.parse(fs.readFileSync(`${REAL}/latest.json`, "utf8")).version;
let dir: string;
const add = (name: string) => fs.appendFileSync(path.join(dir, name), "x");

describe("app downloads", () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "downloads-"));
    fs.cpSync(REAL, dir, { recursive: true });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("agree with latest.json as they are", () => {
    expect(problems(dir, pubkey)).toEqual([]);
  });

  it("fail when the button's installer isn't the newest", () => {
    add("TripMate-Setup.exe");
    expect(problems(dir, pubkey)).toEqual([expect.stringContaining("TripMate-Setup.exe isn't")]);
  });

  it("fail when an installer was swapped without signing it", () => {
    add("TripMate-Setup.exe");
    add(`TripMate_${version}_x64-setup.exe`);
    expect(problems(dir, pubkey)).toEqual([expect.stringContaining("doesn't match its signature")]);
  });

  it("fail when a newer installer or another APK is there but latest.json wasn't updated", () => {
    add("TripMate_99.0.0_x64-setup.exe");
    add("TripMate.apk");
    expect(problems(dir, pubkey)).toEqual([
      expect.stringContaining("is newer than latest.json"),
      expect.stringContaining("TripMate.apk isn't the one"),
    ]);
  });

  it("fail when the version was bumped without its file", () => {
    const file = path.join(dir, "latest.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(`"${version}"`, '"9.9.9"'));
    expect(problems(dir, pubkey).join()).toContain("TripMate_9.9.9_x64-setup.exe is missing");
  });

  it("let Android stay on an older version, but not get ahead", () => {
    const file = path.join(dir, "latest.json");
    const latest = JSON.parse(fs.readFileSync(file, "utf8"));
    const android = (v: string) => {
      latest.android.version = v;
      fs.writeFileSync(file, JSON.stringify(latest));
      return problems(dir, pubkey);
    };
    expect(android("1.0.0")).toEqual([]);
    expect(android("99.0.0")).toEqual([expect.stringContaining("Android is 99.0.0")]);
  });
});
