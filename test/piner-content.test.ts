import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";

const actor = { actorType: "founder" as const, subject: "content-test-founder" };

type PublicBundle = {
  release: null | { id: string; releaseNumber: number };
  copy: Record<string, string>;
};

type FounderRegistry = {
  release: null | { id: string; releaseNumber: number };
  entries: Array<{ key: string; publishedValue: string; draftValue: string | null; hasDraft: boolean }>;
  releases: Array<{ id: string; releaseNumber: number }>;
};

describe("Piner content CMS", () => {
  it("keeps drafts private, publishes coherent releases, and rolls back by creating a later release", async () => {
    const initialResponse = await SELF.fetch("https://core.test/v1/piner/content?locale=vi-VN");
    expect(initialResponse.status).toBe(200);
    const initial = await initialResponse.json<PublicBundle>();
    expect(initial.release).toBeNull();
    expect(initial.copy["piner.membership.experience.label"]).toBe("Trải nghiệm");
    expect(initial.copy["piner.explore.premium.locked_badge"]).toBe("Chỉ trong Trải nghiệm");

    const founderBefore = await executeFounderRequest(env, { method: "GET", path: "/content/piner" }, actor);
    expect(founderBefore.status).toBe(200);
    const registryBefore = founderBefore.body as FounderRegistry;
    expect(registryBefore.entries.length).toBeGreaterThan(100);

    const draft = await executeFounderRequest(env, {
      method: "PUT",
      path: "/content/piner",
      body: { key: "piner.nav.home", value: "Bắt đầu" },
    }, actor);
    expect(draft.status).toBe(200);

    const stillPublished = await (await SELF.fetch("https://core.test/v1/piner/content")).json<PublicBundle>();
    expect(stillPublished.copy["piner.nav.home"]).toBe("Trang chủ");

    const firstPublish = await executeFounderRequest(env, {
      method: "POST",
      path: "/content/piner/publish",
      body: {},
    }, actor);
    expect(firstPublish.status).toBe(201);
    const firstRelease = (firstPublish.body as { release: { id: string; releaseNumber: number } }).release;
    expect(firstRelease.releaseNumber).toBe(1);

    const published = await (await SELF.fetch("https://core.test/v1/piner/content")).json<PublicBundle>();
    expect(published.release?.id).toBe(firstRelease.id);
    expect(published.copy["piner.nav.home"]).toBe("Bắt đầu");
    expect(published.copy["piner.practice.experience_ended"]).toBe("TRẢI NGHIỆM ĐÃ KẾT THÚC");

    await executeFounderRequest(env, {
      method: "PUT",
      path: "/content/piner",
      body: { key: "piner.nav.home", value: "PINO Home" },
    }, actor);
    const secondPublish = await executeFounderRequest(env, {
      method: "POST",
      path: "/content/piner/publish",
      body: {},
    }, actor);
    const secondRelease = (secondPublish.body as { release: { id: string; releaseNumber: number } }).release;
    expect(secondRelease.releaseNumber).toBe(2);
    expect((await (await SELF.fetch("https://core.test/v1/piner/content")).json<PublicBundle>()).copy["piner.nav.home"]).toBe("PINO Home");

    const rollback = await executeFounderRequest(env, {
      method: "POST",
      path: "/content/piner/rollback",
      body: { releaseId: firstRelease.id },
    }, actor);
    expect(rollback.status).toBe(201);
    const rollbackRelease = (rollback.body as { release: { releaseNumber: number } }).release;
    expect(rollbackRelease.releaseNumber).toBe(3);
    expect((await (await SELF.fetch("https://core.test/v1/piner/content")).json<PublicBundle>()).copy["piner.nav.home"]).toBe("Bắt đầu");
  });
});
