import { describe, expect, it } from "vitest";
import { reorderArray } from "../reorder.ts";

describe("reorderArray", () => {
  it("moves an element forward and backward while preserving immutability", () => {
    const original = ["a", "b", "c", "d"];
    expect(reorderArray(original, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorderArray(original, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(original).toEqual(["a", "b", "c", "d"]);
  });

  it("returns an unchanged copy for invalid or identical indices", () => {
    const original = ["x", "y", "z"];
    expect(reorderArray(original, 1, 1)).toEqual(["x", "y", "z"]);
    expect(reorderArray(original, -1, 2)).toEqual(["x", "y", "z"]);
    expect(reorderArray(original, 0, 5)).toEqual(["x", "y", "z"]);
  });
});
