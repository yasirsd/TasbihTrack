import { z } from "zod";

// Reject oversized collections before item parsing. Zod 4.6.6+ also checks
// array size before walking elements; this pre-check keeps the same bound
// even if a later schema change walks items earlier.
export function boundedArray<T extends z.ZodType>(item: T, max: number) {
  return z.unknown().refine(
    value => !Array.isArray(value) || value.length <= max,
    { message: "Array exceeds the import limit of " + max },
  ).pipe(z.array(item).max(max));
}
