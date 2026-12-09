export const COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS = [
  "MAID_INACTIVE",
  "MAID_DEPARTED",
] as const;

export type ComplaintAdministrativeCloseReason =
  (typeof COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS)[number];

export function isComplaintAdministrativeCloseReason(
  value: unknown,
): value is ComplaintAdministrativeCloseReason {
  return COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS.some((reason) => reason === value);
}
