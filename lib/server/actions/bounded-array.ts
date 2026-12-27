import { z } from "zod";

// Zod 3's array.max reports an issue but still parses every element.
export function boundedArray<T extends z.ZodTypeAny>(item: T, max: number) {
  return z.unknown().refine(
    value => !Array.isArray(value) || value.length <= max,
    { message: "Array exceeds the import limit of " + max },
  ).pipe(z.array(item).max(max));
}
