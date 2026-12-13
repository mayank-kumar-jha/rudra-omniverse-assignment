import { describe, expect, it, vi } from "vitest";
import { createPipeline, validateLocally } from "../src/ai.js";
import { demoBrief } from "../src/demo.js";

const gemini = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock("@google/generative-ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("@google/generative-ai")>(),
  GoogleGenerativeAI: class {
    getGenerativeModel() { return { generateContent: gemini.generateContent }; }
  },
}));

const context = { ...demoBrief, platform: "INSTAGRAM" as const };
const config = { AI_PROVIDER: "local" as const, GEMINI_MODEL: "test-model" };
const knownCopy = {
  caption: "Fieldwork Coffee is an independent coffee roaster in Portland, Oregon.",
  cta: "Learn more.", hashtags: ["#FieldworkCoffee"],
};
const hallucinatedCopy = {
  caption: "We have 5000 subscribers. Take 30% off today. We won the Best Coffee award.",
  cta: "Get free shipping.", hashtags: ["#CertifiedOrganic"],
};
const answer = (value: unknown) => ({ response: { text: () => JSON.stringify(value) } });

describe("claim validation", () => {
  it("accepts source wording and neutral calls to action", () => {
    expect(validateLocally(context, knownCopy)).toEqual([]);
  });

  it("flags unsupported figures, discounts, awards, CTA claims and hashtags", () => {
    expect(validateLocally(context, hallucinatedCopy).map((item) => item.claim)).toEqual([
      "We have 5000 subscribers.", "Take 30% off today.", "We won the Best Coffee award.",
      "Get free shipping.", "#CertifiedOrganic",
    ]);
  });

  it("allows the same offer when the source explicitly supports it", () => {
    const description = context.description + " Take 30% off today.";
    expect(validateLocally({ ...context, description }, { ...knownCopy, caption: "Take 30% off today." })).toEqual([]);
  });

  it("generates distinct drafts and grounds regeneration in the source", async () => {
    const pipeline = createPipeline(config);
    const original = await pipeline.generate(context);
    const facebook = await pipeline.generate({ ...context, platform: "FACEBOOK" });
    expect(original.report.verdict).toBe("VERIFIED");
    expect(facebook.copy.caption).not.toBe(original.copy.caption);
    const revision = await pipeline.generate(context, { previous: hallucinatedCopy, instruction: "Fix flagged claims",
      report: { provider: "local", findings: validateLocally(context, hallucinatedCopy), verdict: "FLAGGED" } });
    expect(revision.report.verdict).toBe("VERIFIED");
    expect(revision.copy.caption).not.toContain("5000");
  });

  it("calls a separate Gemini review and independently checks high-risk claims", async () => {
    gemini.generateContent.mockReset().mockResolvedValueOnce(answer(hallucinatedCopy)).mockResolvedValueOnce(answer({ findings: [] }));
    const pipeline = createPipeline({ ...config, AI_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
    const output = await pipeline.generate(context);
    expect(gemini.generateContent).toHaveBeenCalledTimes(2);
    const reviewInput = JSON.parse(gemini.generateContent.mock.calls[1]![0] as string);
    expect(reviewInput).toEqual({ business: context.name, description: context.description, copy: hallucinatedCopy });
    expect(output.report.verdict).toBe("FLAGGED");
    expect(output.report.findings.map((item) => item.claim)).toContain("Take 30% off today.");
  });

  it("rejects Gemini findings that do not quote copy", async () => {
    gemini.generateContent.mockReset().mockResolvedValueOnce(answer({ findings: [{ claim: "invented excerpt", reason: "unsupported" }] }));
    const pipeline = createPipeline({ ...config, AI_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
    await expect(pipeline.validate(context, knownCopy)).rejects.toMatchObject({ status: 502 });
  });
});
