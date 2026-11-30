/// <reference types="jest" />
import type { HailRequest } from "../../../core/domain/types";

let mockStates: any[] = [], mockIndex = 0, mockEffect: () => void;
const mockStorage = { getItem: jest.fn(), setItem: jest.fn() };
jest.mock("react", () => ({
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => void) => { mockEffect = fn; },
  useState: (initial: unknown) => { const index = mockIndex++; if (!(index in mockStates)) mockStates[index] = initial; return [mockStates[index], (value: unknown) => { mockStates[index] = value; }]; },
}));
jest.mock("../../../core/storage/app-storage", () => ({ appStorage: mockStorage }));

/** A fresh module registry, as after the app was closed and reopened. */
function openApp() {
  jest.resetModules();
  mockStates = [];
  return require("../useCommuterRoute") as typeof import("../useCommuterRoute");
}
function render(app: typeof import("../useCommuterRoute")) { mockIndex = 0; return app.useCommuterRoute(); }
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => { mockStorage.getItem.mockReset().mockResolvedValue(null); mockStorage.setItem.mockReset().mockResolvedValue(undefined); });

test("the route starts on FORWARD", async () => {
  const app = openApp();
  expect(render(app)).toMatchObject({ route: "FORWARD", ready: false });
  mockEffect(); await flush();
  expect(render(app)).toMatchObject({ route: "FORWARD", ready: true });
});

test("the last choice is saved and restored when the app is reopened", async () => {
  let app = openApp();
  render(app).saveRoute("REVERSE");
  expect(mockStorage.setItem).toHaveBeenCalledWith(app.ROUTE_STORAGE_KEY, "REVERSE");
  mockStorage.getItem.mockResolvedValue("REVERSE");
  app = openApp();
  render(app); mockEffect(); await flush();
  expect(render(app)).toMatchObject({ route: "REVERSE", ready: true });
});

test("returning to the dashboard keeps the choice at once, even if storage failed", async () => {
  mockStorage.setItem.mockRejectedValue(new Error("storage"));
  const app = openApp();
  render(app).saveRoute("REVERSE");
  await flush();
  mockStates = [];
  expect(render(app)).toMatchObject({ route: "REVERSE", ready: true });
});

test("unreadable storage falls back to FORWARD instead of blocking hails", async () => {
  mockStorage.getItem.mockRejectedValue(new Error("storage"));
  const app = openApp();
  render(app); mockEffect(); await flush();
  expect(render(app)).toMatchObject({ route: "FORWARD", ready: true });
});

describe("sent hail memory", () => {
  const hail = (data: Partial<HailRequest> = {}): HailRequest => ({ id: "copy-1", pickup_name: "", passenger_count: 1, created_at: "", status: "PENDING", expires_at: "2026-11-30T00:03:00.000000Z", ...data });
  const sent = { route: "REVERSE", unitIds: ["unit-1"] } as const;
  const load = () => { jest.resetModules(); return require("../sent-hail") as typeof import("../sent-hail"); };

  test("finds the hail by id or by another unit's copy, in either date format", () => {
    const memory = load();
    memory.rememberSentHail("user", hail(), sent);
    expect(memory.findSentHail("user", hail({ expires_at: null }))).toEqual(sent);
    expect(memory.findSentHail("user", hail({ id: "copy-2", expires_at: "2026-11-30T00:03:00+00:00" }))).toEqual(sent);
  });

  test("ignores other hails, other accounts, and hails sent before the app was reopened", () => {
    const memory = load();
    memory.rememberSentHail("user", hail(), sent);
    expect(memory.findSentHail("user", hail({ id: "later", expires_at: "2026-11-30T00:09:00Z" }))).toBeNull();
    expect(memory.findSentHail("user", hail({ id: "unknown", expires_at: null }))).toBeNull();
    expect(memory.findSentHail("someone-else", hail())).toBeNull();
    expect(load().findSentHail("user", hail())).toBeNull();
  });
});
