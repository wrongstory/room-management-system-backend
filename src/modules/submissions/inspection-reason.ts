/** Trim only the edges. PostgreSQL text stores Unicode scalars and cannot store NUL. */
export function normalizeInspectionReasonText(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (
    !text || text.includes("\0") || /\p{Surrogate}/u.test(text) ||
    [...text].length > 500
  ) return null;
  return text;
}
