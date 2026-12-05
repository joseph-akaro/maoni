import { describe, expect, it } from "vitest";
import { containsPii, MASK, maskPii } from "@/modules/responses/pii";

// BR-09: likely personal details in free text are detected and masked.
describe("personal-detail detection", () => {
  it.each([
    "Email me at jane.doe@example.co.ke",
    "My number is 0712 345 678",
    "call +256-772-123456 please",
    "(0712) 345678",
    "ID 23456789",
    "NIN CM12345678901A",
  ])("flags %s", (text) => {
    expect(containsPii(text)).toBe(true);
  });

  it.each([
    "Great service, thank you!",
    "Waited 45 minutes at counter 3",
    "Rated 10/10, see you in 2026",
    "VERYDISAPPOINTED with the queue",
    "",
  ])("does not flag %s", (text) => {
    expect(containsPii(text)).toBe(false);
  });

  it("masks every match and keeps the rest of the text", () => {
    expect(maskPii("Call 0712 345 678 or mail a@b.com, thanks")).toBe(`Call ${MASK} or mail ${MASK}, thanks`);
  });
});
