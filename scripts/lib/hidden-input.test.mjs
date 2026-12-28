import { describe, expect, it } from "vitest";
import { applyHiddenChunk } from "./hidden-input.mjs";

describe("hidden password input", () => {
  it("preserves pasted special characters exactly", () => {
    const pasted = "p@ss:w/ord?#[] !%+\t";
    const result = applyHiddenChunk("", `${pasted}\r`);
    expect(result.done).toBe(true);
    expect(result.value).toBe(pasted);
    expect(result.value.length).toBe(pasted.length);
  });

  it("strips bracketed paste markers without changing the password", () => {
    const pasted = "Ab1!@#%^";
    const result = applyHiddenChunk("", `\u001b[200~${pasted}\u001b[201~\r`);
    expect(result.value).toBe(pasted);
  });

  it("does not trim spaces", () => {
    const result = applyHiddenChunk("", "  secret  \n");
    expect(result.value).toBe("  secret  ");
  });

  it("preserves a pasted passphrase with spaces and special characters", () => {
    const pasted = "Correct Horse  battery!#1";
    const result = applyHiddenChunk("", `\u001b[200~${pasted}\u001b[201~\r`);
    expect(result.value).toBe(pasted);
  });
});
