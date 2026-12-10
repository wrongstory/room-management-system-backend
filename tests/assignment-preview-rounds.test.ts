import { describe, expect, it } from "vitest";
import {
  optimizeAssignmentPreview,
  type PreviewSnapshot,
  type PreviewTarget,
} from "../src/modules/assignments/assignment-preview-core.js";

const day = "2037-01-05";
const at = (time: string) => `${day}T${time}:00+09:00`;
function round(
  id: string, checkInAt: string, departure: string, dueAt: string | null,
  values: Partial<PreviewTarget> = {},
): PreviewTarget {
  return {
    cleaningTargetId: id, roomId: "round-room", roomNumber: "601", roomTypeCode: "standard",
    elevatorZone: "A", feeSnapshot: 30000, availableFrom: at(departure),
    dueAt: dueAt === null ? null : at(dueAt), serviceDate: day, status: "unassigned",
    assignmentVersion: 1, source: "scheduled_checkout", cleaningKind: "checkout",
    domainIdentity: {
      reservationId: `reservation-${id}`, checkoutObligationId: `obligation-${id}`,
      plannedTargetId: id, currentTargetId: null, reservationStatus: "active",
      obligationStatus: "private", checkInAt, checkOutAt: at(departure),
      actualCheckInAt: null, actualCheckoutAt: null, roomReservations: [],
    },
    blockedReason: null, recleanMaidProfileId: null, currentAssignment: null, activeAttempt: null,
    ...values,
  };
}
function rounds(): [PreviewTarget, PreviewTarget] {
  // IDs intentionally oppose time order. The last round may have an open dueAt.
  return [
    round("z-overnight", "2037-01-04T16:00:00+09:00", "11:00", "11:30"),
    round("a-day-use", at("12:00"), "16:00", null),
  ];
}
function snapshot(targets: PreviewTarget[], maidIds = ["maid-a"]): PreviewSnapshot {
  return {
    serviceDate: day, planningAt: at("09:00"),
    durationPolicy: null,
    maids: maidIds.map((maidProfileId) => ({
      maidProfileId, maidDisplayName: maidProfileId, role: "maid", status: "active",
      availabilityVersion: 1, available: true,
    })),
    targets,
  };
}
function identity(target: PreviewTarget): Record<string, unknown> {
  return target.domainIdentity as Record<string, unknown>;
}
function assign(target: PreviewTarget, maidProfileId = "maid-a"): PreviewTarget {
  return {
    ...target, status: "notified",
    currentAssignment: {
      assignmentId: `assignment-${target.cleaningTargetId}`, maidProfileId, sequenceNumber: 3,
      revision: target.assignmentVersion, serviceDate: target.serviceDate,
      availableFrom: target.availableFrom, dueAt: target.dueAt,
      targetAssignmentVersion: target.assignmentVersion,
    },
  };
}

describe("same-room checkout round assignment planning", () => {
  it("keeps distinct overnight/day-use targets and fees in chronological order", async () => {
    const input = snapshot(rounds().reverse());
    const before = JSON.stringify(input);
    const result = await optimizeAssignmentPreview(input, "same-room-rounds");
    expect(result.blockedTargets).toEqual([]);
    expect(result.proposedAssignments.map((row) => row.cleaningTargetId)).toEqual([
      "z-overnight", "a-day-use",
    ]);
    expect(result.proposedAssignments.map((row) => row.proposedSequenceNumber)).toEqual([1, 2]);
    expect(result.proposedAssignments.reduce((sum, row) => sum + row.feeSnapshot, 0)).toBe(60000);
    expect(JSON.stringify(input)).toBe(before);
    expect(JSON.stringify(result)).not.toContain("reservation-z-overnight");
  });

  it.each(["proximity", "balanced_zone_fee"] as const)(
    "plans three distinct same-day rounds with %s without replacing another round",
    async (strategy) => {
      const [first, second] = rounds();
      second.dueAt = at("16:30");
      const third = round("third-day-use", at("17:00"), "20:00", null);
      const result = await optimizeAssignmentPreview(
        snapshot([third, second, first], ["maid-a", "maid-b"]), "three-rounds", strategy,
        new Map([["maid-a", 0], ["maid-b", 0]]),
      );
      expect(result.proposedAssignments).toHaveLength(3);
      expect(new Set(result.proposedAssignments.map((row) => row.cleaningTargetId)).size).toBe(3);
      expect(result.blockedTargets).toEqual([]);
    },
  );

  it("preserves a notified earlier assignment and appends the next round", async () => {
    const [first, second] = rounds();
    const input = snapshot([second, assign(first)]);
    const before = JSON.stringify(input.targets[1]);
    const result = await optimizeAssignmentPreview(input, "fixed-round");
    expect(result.fixedAssignments).toHaveLength(1);
    expect(result.fixedAssignments[0]).toMatchObject({
      cleaningTargetId: "z-overnight", maidProfileId: "maid-a", proposedSequenceNumber: 3,
    });
    expect(result.proposedAssignments).toMatchObject([
      { cleaningTargetId: "a-day-use", maidProfileId: "maid-a", proposedSequenceNumber: 4 },
    ]);
    expect(JSON.stringify(input.targets[1])).toBe(before);
  });

  it("does not append an earlier round behind an immutable later assignment", async () => {
    const [first, second] = rounds();
    const result = await optimizeAssignmentPreview(snapshot([first, assign(second)]), "fixed-later");
    expect(result.fixedAssignments).toHaveLength(1);
    expect(result.proposedAssignments).toEqual([]);
    expect(result.blockedTargets).toEqual([]);
    expect(result.remainingUnassignedTargets).toHaveLength(1);
  });

  it("checks every immutable fixed round even when manual sequence order is reversed", async () => {
    const [first, second] = rounds();
    first.dueAt = at("11:30");
    identity(second).checkInAt = at("14:00");
    const middle = round("middle-round", at("12:00"), "13:00", "13:30");
    const earlyFixed = assign(first), lateFixed = assign(second);
    if (!earlyFixed.currentAssignment || !lateFixed.currentAssignment) throw new Error("Missing fixture");
    lateFixed.currentAssignment.sequenceNumber = 1;
    earlyFixed.currentAssignment.sequenceNumber = 2;
    const result = await optimizeAssignmentPreview(snapshot([earlyFixed, lateFixed, middle]), "reverse-fixed-rounds");
    expect(result.fixedAssignments).toHaveLength(2);
    expect(result.proposedAssignments).toEqual([]);
    expect(result.remainingUnassignedTargets).toHaveLength(1);
  });

  it("allows a real materialized earlier checkout while retaining its active attempt", async () => {
    const [first, second] = rounds();
    first.source = "manual_checkout";
    first.domainIdentity = {
      ...identity(first), reservationStatus: "checked_out", obligationStatus: "materialized",
      actualCheckoutAt: at("10:55"), currentTargetId: first.cleaningTargetId,
    };
    const fixed = assign(first);
    fixed.activeAttempt = {
      attemptId: "earlier-attempt", maidProfileId: "maid-a", status: "in_progress",
      startedAt: at("11:00"), endedAt: null,
    };
    const before = JSON.stringify(fixed);
    const result = await optimizeAssignmentPreview(snapshot([fixed, second]), "active-prior-round");
    expect(result.fixedAssignments[0]?.cleaningTargetId).toBe("z-overnight");
    expect(JSON.stringify(fixed)).toBe(before);
    expect(result.proposedAssignments).toHaveLength(1);
    expect(result.blockedTargets).toEqual([]);
  });

  it("keeps unresolved prior submissions fixed and uses another eligible maid for future planning", async () => {
    const [first, second] = rounds();
    const fixed = assign(first);
    fixed.activeAttempt = {
      attemptId: "submitted-attempt", maidProfileId: "maid-a", status: "submitted",
      startedAt: at("11:00"), endedAt: at("11:20"),
    };
    const result = await optimizeAssignmentPreview(
      snapshot([fixed, second], ["maid-a", "maid-b"]), "pending-review-round",
    );
    expect(result.fixedAssignments).toHaveLength(1);
    expect(result.proposedAssignments[0]?.maidProfileId).toBe("maid-b");
    expect(result.diagnostics.fixedExclusions).toContainEqual({
      maidProfileId: "maid-a", cleaningTargetId: "z-overnight",
      reasonCodes: ["FIXED_ATTEMPT_WORKFLOW_UNRESOLVED"],
    });
  });

  it("accepts the exact before-arrival deadline boundary without inventing a cleaning duration", async () => {
    const [first, second] = rounds();
    first.dueAt = at("12:00");
    const result = await optimizeAssignmentPreview(snapshot([first, second]), "boundary-round");
    expect(result.proposedAssignments).toHaveLength(2);
  });

  it.each([
    ["overlapping cleaning window", (a: PreviewTarget) => { a.dueAt = at("12:01"); }],
    ["open preceding window", (a: PreviewTarget) => { a.dueAt = null; }],
    ["same reservation", (a: PreviewTarget, b: PreviewTarget) => { identity(b).reservationId = identity(a).reservationId; }],
    ["same obligation", (a: PreviewTarget, b: PreviewTarget) => { identity(b).checkoutObligationId = identity(a).checkoutObligationId; }],
    ["missing provenance", (a: PreviewTarget) => { a.domainIdentity = null; }],
    ["stale plan pointer", (a: PreviewTarget) => { identity(a).plannedTargetId = "retired-target"; }],
    ["stale materialization pointer", (a: PreviewTarget) => { identity(a).currentTargetId = "other-target"; }],
    ["overlapping stays", (_a: PreviewTarget, b: PreviewTarget) => { identity(b).checkInAt = at("10:30"); }],
    ["unknown departure", (a: PreviewTarget) => { identity(a).checkOutAt = null; }],
    ["late actual departure", (a: PreviewTarget) => {
      a.domainIdentity = { ...identity(a), reservationStatus: "checked_out", obligationStatus: "materialized",
        currentTargetId: a.cleaningTargetId, actualCheckoutAt: at("12:30") };
    }],
    ["uncertain manual request", (a: PreviewTarget) => { a.source = "manual_room_request"; a.cleaningKind = "additional"; }],
    ["reclean obligation", (a: PreviewTarget) => {
      a.source = "inspection_reclean"; a.cleaningKind = "reclean"; a.recleanMaidProfileId = "maid-a";
    }],
    ["different service date", (a: PreviewTarget) => {
      a.serviceDate = "2037-01-04"; a.availableFrom = "2037-01-04T11:00:00+09:00";
      a.dueAt = "2037-01-04T11:30:00+09:00";
      identity(a).checkInAt = "2037-01-03T16:00:00+09:00";
      identity(a).checkOutAt = a.availableFrom;
    }],
  ] as const)("retains room conflict for %s", async (_label, mutate) => {
    const [first, second] = rounds();
    mutate(first, second);
    const result = await optimizeAssignmentPreview(snapshot([first, second]), "ambiguous-round");
    expect(result.proposedAssignments).toEqual([]);
    expect(result.blockedTargets.map((row) => row.reason)).toEqual([
      "ASSIGNMENT_ROOM_CONFLICT", "ASSIGNMENT_ROOM_CONFLICT",
    ]);
  });

  it("retains authoritative source and execution blockers", async () => {
    const [first, second] = rounds();
    second.blockedReason = "PREVIOUS_ROOM_WORKFLOW_ACTIVE";
    const result = await optimizeAssignmentPreview(snapshot([first, second]), "db-blocked-round");
    expect(result.proposedAssignments.map((row) => row.cleaningTargetId)).toEqual([first.cleaningTargetId]);
    expect(result.blockedTargets[0]?.reason).toBe("PREVIOUS_ROOM_WORKFLOW_ACTIVE");
  });
});
