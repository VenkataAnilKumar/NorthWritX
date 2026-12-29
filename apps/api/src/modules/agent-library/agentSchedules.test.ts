import { beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../lib/supabase";
import { dispatchNoticeSchedules, noticeSchedules } from "./agentSchedules.service";

vi.mock("../research/research.service", () => ({ memoPilot: vi.fn() }));
vi.mock("../../lib/audit", () => ({ recordAudit: vi.fn() }));
const rpc = vi.fn();
const db = { rpc } as unknown as Db;
const save = { action: "save", source_run: "10000000-0000-4000-8000-000000000001", revision: 0, frequency: "weekly", day: 1,
    time: "09:00", time_zone: "America/Toronto" };
beforeEach(() => {
    vi.resetAllMocks();
    rpc.mockResolvedValue({ data: { schedules: [], setups: [] } });
});

it("accepts only a complete local time in a named zone", async () => {
    for (const input of [{ ...save, time: "24:00" }, { ...save, time_zone: "+05:00" }, { ...save, time_zone: "Mars/Base" }, { ...save, day: 0 },
        { ...save, day: undefined }, { ...save, frequency: "daily" }, { ...save, frequency: "monthly", day: 31 }, { ...save, frequency: "hourly" },
        { ...save, actor: "other" }, { action: "pause", source_run: save.source_run, revision: 0 }])
        expect(await noticeSchedules(db, "user", "firm", { input })).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
    expect(await noticeSchedules(db, "user", "personal", { input: save })).toMatchObject({ ok: true });
    expect(rpc).toHaveBeenCalledWith("notice_schedules", { p_actor: "user", p_org: null, p_data: save });
});

it("explains why a schedule cannot be saved", async () => {
    for (const [error, expected] of [[{ code: "P0001", message: "setup_inactive" }, { kind: "conflict", detail: expect.stringContaining("Enable this setup") }],
        [{ code: "P0001", message: "stale_schedule" }, { kind: "conflict", detail: expect.stringContaining("Reload") }],
        [{ code: "NW403" }, { kind: "forbidden" }], [{ code: "NW423" }, { kind: "conflict", code: "version_unavailable" }],
        [{ code: "P0002" }, { kind: "not_found" }], [{ code: "22023" }, { kind: "validation" }]] as const) {
        rpc.mockResolvedValueOnce({ error });
        expect(await noticeSchedules(db, "user", "firm", { input: save })).toMatchObject(expected);
    }
});

it("starts due schedules until none are left, and reports a failing database", async () => {
    rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false });
    await dispatchNoticeSchedules(db);
    expect(rpc.mock.calls).toEqual([["dispatch_notice_schedule"], ["dispatch_notice_schedule"], ["dispatch_notice_schedule"]]);
    rpc.mockResolvedValueOnce({ error: { code: "PGRST202" } });
    await expect(dispatchNoticeSchedules(db)).rejects.toMatchObject({ cause: { code: "PGRST202" } });
    rpc.mockResolvedValue({ data: true });
    rpc.mockClear();
    await dispatchNoticeSchedules(db);
    expect(rpc).toHaveBeenCalledTimes(200);
});
