import { describe, expect, it } from "vitest";
import { assertApproved, assertEditable, publishKey, reviewTransition } from "../src/state.js";

describe("post lifecycle", () => {
  it.each(["DRAFT", "PENDING_APPROVAL", "REJECTED", "QUEUED", "SCHEDULED", "PROCESSING", "PUBLISHED", "FAILED"] as const)(
    "rejects publishing from %s even if approval metadata exists", (status) => {
      expect(() => assertApproved(status, new Date())).toThrow("Approve this post");
    },
  );
  it("requires an approval timestamp and an approved status", () => {
    expect(() => assertApproved("APPROVED", null)).toThrow("Approve this post");
    expect(() => assertApproved("APPROVED", new Date())).not.toThrow();
  });
  it("supports human review and protects queued content from changes", () => {
    expect(reviewTransition("DRAFT", "submit")).toBe("PENDING_APPROVAL");
    expect(reviewTransition("PENDING_APPROVAL", "approve")).toBe("APPROVED");
    expect(reviewTransition("APPROVED", "reject")).toBe("REJECTED");
    expect(reviewTransition("REJECTED", "submit")).toBe("PENDING_APPROVAL");
    expect(() => reviewTransition("SCHEDULED", "approve")).toThrow();
    expect(() => assertEditable("PROCESSING")).toThrow();
  });
  it("uses the scheduled instant and a stable immediate token", () => {
    expect(publishKey("postid", "FACEBOOK", null)).toBe("post_postid_facebook_immediate");
    expect(publishKey("postid", "FACEBOOK", new Date("2030-01-01T05:30:00+05:30")))
      .toBe(publishKey("postid", "FACEBOOK", new Date("2030-01-01T00:00:00Z")));
    expect(publishKey("postid", "INSTAGRAM", null)).not.toBe(publishKey("postid", "FACEBOOK", null));
  });
});
