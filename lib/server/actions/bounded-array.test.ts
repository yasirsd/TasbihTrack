import { it, expect, vi } from "vitest";
import { z } from "zod";
import { boundedArray } from "./bounded-array";

it("rejects oversized imports before visiting any item", () => {
  const visit = vi.fn((value: number) => value);
  const schema = boundedArray(z.number().transform(visit), 2);
  expect(schema.safeParse([1, 2, 3]).success).toBe(false);
  expect(visit).not.toHaveBeenCalled();
  expect(schema.parse([1, 2])).toEqual([1, 2]);
  expect(visit).toHaveBeenCalledTimes(2);
  expect(schema.safeParse(["1"]).success).toBe(false);
});
