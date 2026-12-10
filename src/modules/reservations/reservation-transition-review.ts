export const reservationCheckInReviewReasons = [
  "OCCUPANCY_CORRECTION_REQUIRES_REVIEW",
  "STAY_SEGMENT_REQUIRES_REVIEW",
] as const;
export const reservationCheckoutReviewReasons = [
  "DAY_USE_ACTUAL_ARRIVAL_REQUIRED",
  "CHECKOUT_REQUIRES_REVIEW",
] as const;

export interface ReservationTransitionReview {
  checkInReasonCodes: (typeof reservationCheckInReviewReasons)[number][];
  checkoutReasonCode: (typeof reservationCheckoutReviewReasons)[number] | null;
}

export function parseReservationTransitionReview(
  value: unknown,
): ReservationTransitionReview {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Reservation transition review missing");
  }
  const { checkInReasonCodes, checkoutReasonCode } = value as Record<
    string,
    unknown
  >;
  const checkInCodes: readonly unknown[] = reservationCheckInReviewReasons;
  const checkoutCodes: readonly unknown[] = reservationCheckoutReviewReasons;
  if (
    !Array.isArray(checkInReasonCodes) ||
    !checkInReasonCodes.every((code) => checkInCodes.includes(code)) ||
    (checkoutReasonCode !== null && !checkoutCodes.includes(checkoutReasonCode))
  ) {
    throw new Error("Reservation transition review invalid");
  }
  return {
    checkInReasonCodes,
    checkoutReasonCode,
  } as ReservationTransitionReview;
}
