import { describe, expect, it } from "vitest";
import {
  createOpenAiCompatibleModeration,
  MODERATION_MODEL,
  ModerationUnavailableError,
} from "#src/chat/moderation.ts";

const KEY = "test-moderation-key";

function moderationAnswering(answer: () => Promise<Response>) {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const fetchFake: typeof fetch = (url, init) => {
    requests.push({ url: typeof url === "string" ? url : "", init });
    return answer();
  };
  const moderate = createOpenAiCompatibleModeration({
    baseUrl: "https://moderation.example/v1",
    providerApiKey: KEY,
    fetch: fetchFake,
    timeoutMs: 1000,
  });
  return { moderate, requests };
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const flagged = (categories: Record<string, boolean>) =>
  json({ results: [{ flagged: true, categories }] });

describe("createOpenAiCompatibleModeration", () => {
  it("posts the prompt to /moderations with the key and allows an unflagged one", async () => {
    const { moderate, requests } = moderationAnswering(() =>
      json({ results: [{ flagged: false, categories: { violence: false } }] }),
    );
    expect(await moderate("hello")).toEqual({ allow: true });
    expect(requests[0]?.url).toBe("https://moderation.example/v1/moderations");
    expect(requests[0]?.init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { authorization: `Bearer ${KEY}` },
    });
    expect(JSON.parse(requests[0]?.init?.body as string)).toEqual({
      model: MODERATION_MODEL,
      input: "hello",
    });
  });

  it("names a flagged prompt by its category family", async () => {
    const { moderate } = moderationAnswering(() =>
      flagged({ "self-harm/intent": true, violence: false }),
    );
    expect(await moderate("x")).toEqual({ refuse: "CONTENT_REFUSED", category: "self-harm" });
  });

  it("names an unknown or missing category other", async () => {
    const { moderate } = moderationAnswering(() => flagged({ "new-kind": true }));
    expect(await moderate("x")).toEqual({ refuse: "CONTENT_REFUSED", category: "other" });
  });

  it.each([
    ["an HTTP error", () => json({ error: "down" }, 500)],
    ["an unreadable answer", () => json({ results: [] })],
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
  ])("throws MODERATION_UNAVAILABLE on %s", async (_name, answer) => {
    const { moderate } = moderationAnswering(answer);
    const error: unknown = await moderate("x").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ModerationUnavailableError);
    expect(error).toMatchObject({ code: "MODERATION_UNAVAILABLE" });
  });
});
