const checkoutRoles = ["cleaning-proof", "bomb-proof", "issue-proof"] as const;

export type CheckoutInstruction = {
  slotKey: typeof checkoutRoles[number];
  description: string;
};

/** Project just the instructions stored on this checkout target's frozen v9 roles. */
export function assignmentCheckoutInstructions(
  kind: string,
  snapshot: Record<string, unknown>,
): { checkoutInstructions?: CheckoutInstruction[] } {
  const slots = snapshot.photoSlots;
  if (kind !== "checkout" || typeof snapshot.version !== "number" || snapshot.version < 9 ||
    !Array.isArray(slots) || slots.length !== checkoutRoles.length) return {};

  const instructions: CheckoutInstruction[] = [];
  for (const [index, slotKey] of checkoutRoles.entries()) {
    const slot: unknown = slots[index];
    if (!slot || typeof slot !== "object" || !("slotKey" in slot) || slot.slotKey !== slotKey) return {};
    if (!("description" in slot)) continue;
    const text = slot.description;
    if (typeof text !== "string" || !text || text.trim() !== text || Array.from(text).length > 200) {
      throw new Error("Invalid frozen checkout instructions");
    }
    instructions.push({ slotKey, description: text });
  }
  return instructions.length ? { checkoutInstructions: instructions } : {};
}
