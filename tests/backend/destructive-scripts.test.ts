/** @vitest-environment node */
// db:seed, db:clear and reset_users must never touch production. Every database call is
// replaced below, so these tests can't reach a real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ connect: vi.fn(), wipe: vi.fn() }));
vi.mock("dotenv/config", () => ({}));
vi.mock("@shared/schema", () => {
  const model = { deleteMany: db.wipe, create: db.wipe, findOneAndUpdate: db.wipe };
  return {
    connectMongo: db.connect,
    UserModel: model,
    TripModel: model,
    PackingListModel: model,
    JournalEntryModel: model,
  };
});
vi.mock("mongoose", () => ({
  default: { connection: { collections: { users: { deleteMany: db.wipe } } } },
}));

const scripts = {
  "db:seed": () => import("../../server/scripts/seed"),
  "db:clear": () => import("../../server/scripts/clearDb"),
  reset_users: () => import("../../scripts/reset_users"),
};
const everyOverride = {
  ALLOW_PROD_DB_DESTRUCTIVE: "true",
  FORCE_DB_SEED: "1",
  FORCE_DB_CLEAR: "1",
};

let exit: ReturnType<typeof vi.spyOn>;
let errors: ReturnType<typeof vi.spyOn>;
async function run(name: keyof typeof scripts, env: Record<string, string | undefined>) {
  const all = { MONGODB_URI: "mongodb://db.invalid/none", JWT_SECRET: "x", SESSION_SECRET: "x" };
  for (const [key, value] of Object.entries({ ...all, ...env })) vi.stubEnv(key, value);
  await scripts[name]();
  await vi.waitFor(() => expect(exit).toHaveBeenCalled());
}

beforeEach(() => {
  vi.resetModules();
  db.connect.mockReset();
  db.wipe.mockReset();
  exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(["db:seed", "db:clear", "reset_users"] as const)("%s", (name) => {
  it.each([
    ["production", "tripmate"],
    ["production", undefined],
    ["production", "tripmate_staging"],
    ["development", "tripmate"],
    ["development", undefined],
    ["development", ""],
  ])("refuses NODE_ENV=%s with database %j, even with the old overrides", async (env, dbName) => {
    await run(name, { NODE_ENV: env, MONGODB_DB_NAME: dbName, ...everyOverride });
    expect(exit).toHaveBeenCalledWith(1);
    expect(String(errors.mock.calls[0][1])).toContain(`[${name}] Refusing to run`);
    expect(db.connect).not.toHaveBeenCalled();
    expect(db.wipe).not.toHaveBeenCalled();
  });

  it("still goes ahead on a development database", async () => {
    // Stop at the first write; getting that far proves the guard let it through.
    db.wipe.mockRejectedValue(new Error("stop here"));
    await run(name, { NODE_ENV: "development", MONGODB_DB_NAME: "tripmate_dev" });
    expect(db.connect).toHaveBeenCalledOnce();
    expect(db.wipe).toHaveBeenCalledOnce();
  });
});
