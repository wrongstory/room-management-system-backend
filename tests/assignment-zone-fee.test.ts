import { describe, expect, it } from "vitest";
import {
  optimizeAssignmentPreview,
  type AssignmentPreviewResult,
  type PreviewSnapshot,
  type PreviewTarget,
} from "../src/modules/assignments/assignment-preview-core.js";
import { zeroPreviewSnapshot } from "./fixtures/assignment-preview.js";

const date = "2037-01-05";
const base = zeroPreviewSnapshot(date);

function room(number: number, zone: string, fee = 20000): PreviewTarget {
  const template = base.targets[0];
  if (!template) throw new Error("Missing preview fixture");
  return {
    ...template,
    cleaningTargetId: `target-${number}`,
    roomId: `room-${number}`,
    roomNumber: String(number),
    roomTypeCode: "standard",
    elevatorZone: zone,
    feeSnapshot: fee,
  };
}

function fixed(target: PreviewTarget, maid: string, sequenceNumber = 1): PreviewTarget {
  return {
    ...target,
    status: "notified",
    currentAssignment: {
      assignmentId: `fixed-${target.roomNumber}`,
      maidProfileId: maid,
      revision: 1,
      targetAssignmentVersion: target.assignmentVersion,
      sequenceNumber,
      serviceDate: date,
      availableFrom: target.availableFrom,
      dueAt: target.dueAt,
    },
  };
}

function board(targets: PreviewTarget[], maidIds = ["a", "b"]): PreviewSnapshot {
  return {
    ...base,
    maids: maidIds.map(maidProfileId => ({
      role: "maid", status: "active", available: true, availabilityVersion: 1,
      maidProfileId, maidDisplayName: maidProfileId,
    })),
    targets,
  };
}

function preview(snapshot: PreviewSnapshot, days: Record<string, number> = {}, seed = "zone-fee") {
  const history = new Map(snapshot.maids.map(m => [m.maidProfileId, days[m.maidProfileId] ?? 0]));
  return optimizeAssignmentPreview(snapshot, seed, "balanced_zone_fee", history);
}

function crossers(result: AssignmentPreviewResult): string[] {
  const rows = [...result.fixedAssignments, ...result.proposedAssignments];
  return result.maidSummaries.filter(maid =>
    new Set(rows.filter(r => r.maidProfileId === maid.maidProfileId).map(r => r.elevatorZone)).size > 1
  ).map(maid => maid.maidProfileId);
}

function fivePlusOne(first = "A", second = "B", lastRoom = 711) {
  return board([...Array.from({ length: 5 }, (_, i) => room(601 + i, first)), room(lastRoom, second)]);
}

describe("balanced zone and fee recommendation", () => {
  it("balances 30,000/20,000 rooms inside a single zone across two floors", async () => {
    const result = await preview(board([
      room(101, "A", 30000), room(102, "A", 30000),
      room(201, "A", 20000), room(202, "A", 20000),
    ]));
    expect(result.proposedAssignments).toHaveLength(4);
    expect(result.maidSummaries.map(maid => maid.totalFee)).toEqual([50000, 50000]);
    expect(result.objectiveScore.routeScore).toMatchObject({ zoneChanges: 0, floorDistance: 2 });
  });

  it.each([
    ["A", "B", 611], ["B", "A", 711], ["B", "C", 711], ["C", "B", 511],
  ] as const)("balances five %s rooms and one %s room at %d with exactly one crossing", async (first, second, lastRoom) => {
    const result = await preview(fivePlusOne(first, second, lastRoom));
    expect(result.proposedAssignments).toHaveLength(6);
    expect(result.maidSummaries.map(maid => maid.totalFee)).toEqual([60000, 60000]);
    expect(result.objectiveScore.routeScore.zoneChanges).toBe(1);
    expect(crossers(result)).toHaveLength(1);
  });

  it.each([
    ["A", "C", 611], ["A", "B", 811], ["B", "C", 11],
  ] as const)("never crosses from %s to %s via an ineligible boundary at %d", async (first, second, lastRoom) => {
    const result = await preview(fivePlusOne(first, second, lastRoom));
    expect(result.proposedAssignments).toHaveLength(6);
    expect(crossers(result)).toEqual([]);
    expect(result.objectiveScore.feeSpread).toBe(80000);
  });

  it("opens the exception strictly above one room fee", async () => {
    for (const [otherFee, expectedOwner] of [[5000, "a"], [4999, "b"]] as const) {
      const result = await preview(board([
        fixed(room(601, "A", 30000), "a"), fixed(room(611, "B", otherFee), "b"), room(602, "A", 5000),
      ]));
      expect(result.proposedAssignments.map(r => r.maidProfileId)).toEqual([expectedOwner]);
    }
  });

  it.each([
    [30000, 13749, "a"], [30000, 13750, "b"], [30001, 13750, "a"],
  ] as const)("requires ceil(%d / 4) improvement when the third maid earns %d", async (maxFee, thirdFee, expectedOwner) => {
    // Moving the 3,750 room drops the maximum by 3,750 and raises the minimum by 3,749 or 3,750.
    const result = await preview(board([
      fixed(room(601, "A", maxFee), "a"), fixed(room(602, "A", maxFee), "a", 2),
      fixed(room(611, "B", 10000), "b"), fixed(room(621, "C", thirdFee), "c"), room(603, "A", 3750),
    ], ["a", "b", "c"]));
    expect(result.proposedAssignments.map(r => r.maidProfileId)).toEqual([expectedOwner]);
  });

  it.each(["A", "C"])("counts a fixed A→B crossing and precludes extending the itinerary into %s", async zone => {
    const result = await preview(board([
      fixed(room(601, "A", 0), "a"), fixed(room(611, "B", 0), "a", 2),
      fixed(room(621, zone, 30000), "b"), fixed(room(622, zone, 30000), "b", 2),
      room(623, zone), room(612, "B", 0),
    ]));
    expect(result.fixedAssignments.filter(r => r.maidProfileId === "a").map(r => [r.roomNumber, r.proposedSequenceNumber]))
      .toEqual([["601", 1], ["611", 2]]);
    expect(result.proposedAssignments.find(r => r.roomNumber === "623")?.maidProfileId).toBe("b");
    expect(result.proposedAssignments.find(r => r.roomNumber === "612")?.maidProfileId).toBe("a");
  });

  it("never uses a fixed unknown zone to bridge A and C", async () => {
    const result = await preview(board([
      fixed(room(601, "A", 0), "a"), fixed(room(605, "unknown", 0), "a", 2),
      fixed(room(621, "C", 30000), "b"), fixed(room(622, "C", 30000), "b", 2), room(623, "C"),
    ]));
    expect(result.proposedAssignments.map(r => r.maidProfileId)).toEqual(["b"]);
  });

  it("retains uncovered rooms for manual adjustment on a single-maid day", async () => {
    const snapshot = board([room(601, "A"), room(611, "B")], ["a"]);
    const result = await preview(snapshot);
    expect(result.proposedAssignments.map(r => r.roomNumber)).toEqual(["601"]);
    expect(result.remainingUnassignedTargets.map(r => r.roomNumber)).toEqual(["611"]);
    expect(result.blockedTargets).toEqual([]);
    for (const legacy of ["proximity", "fee_balance", "room_count_balance"] as const) {
      const previous = await optimizeAssignmentPreview(snapshot, "before", legacy);
      expect(previous.proposedAssignments).toHaveLength(2);
      expect(previous.inputFingerprint).not.toBe(result.inputFingerprint);
    }
  });

  it("leaves all rooms with the existing no-active-maid diagnostic when no maid is present", async () => {
    const result = await preview(board([room(601, "A")], []));
    expect(result.proposedAssignments).toEqual([]);
    expect(result.remainingUnassignedTargets[0]?.reasonCodes).toContain("NO_ACTIVE_MAID");
  });

  it("assigns an otherwise equivalent crossing to the less burdened maid and fingerprints the history", async () => {
    const snapshot = fivePlusOne();
    const aIsRested = await preview(snapshot, { a: 0, b: 2 });
    const bIsRested = await preview(snapshot, { a: 2, b: 0 });
    expect(crossers(aIsRested)).toEqual(["a"]);
    expect(crossers(bIsRested)).toEqual(["b"]);
    expect(aIsRested.inputFingerprint).not.toBe(bIsRested.inputFingerprint);
    const reversed = await preview({
      ...snapshot, targets: [...snapshot.targets].reverse(), maids: [...snapshot.maids].reverse(),
    }, { b: 2, a: 0 }, "other-seed");
    expect(reversed).toEqual({ ...aIsRested, previewSeed: "other-seed" });
  });

  it("handles a full mixed-zone board within the shared two-phase evaluation limit", async () => {
    const zones = ["A", "B", "C"] as const;
    const targets = Array.from({ length: 121 }, (_, i) =>
      room(100 * (3 + Math.floor(i / 14)) + i % 99, zones[i % zones.length]!, i % 7 ? 20000 : 30000)
    );
    const maids = Array.from({ length: 20 }, (_, i) => `m${i}`);
    const result = await preview(board(targets, maids));
    expect(result.proposedAssignments).toHaveLength(121);
    expect(result.remainingUnassignedTargets).toEqual([]);
  });
  it("keeps the original reclean owner and blocks duplicate room targets before scoring", async () => {
    const reclean = { ...room(601, "A", 0), cleaningKind: "reclean", source: "inspection_reclean", recleanMaidProfileId: "a" };
    const first = room(602, "A", 70000);
    const duplicate = { ...first, cleaningTargetId: "duplicate-clean" };
    const result = await preview(board([reclean, first, duplicate, room(611, "B")]));
    expect(result.proposedAssignments.find(r => r.roomNumber === "601")?.maidProfileId).toBe("a");
    expect(result.blockedTargets.map(r => r.reason)).toEqual(["ASSIGNMENT_ROOM_CONFLICT", "ASSIGNMENT_ROOM_CONFLICT"]);
  });
});

