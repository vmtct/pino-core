import { describe, expect, it, vi } from "vitest";
import { executeSpeedSmsHttp, SpeedSmsTransportError } from "../src/integrations/speedsms/speedsms-http-transport";

const TOKEN = "private-staging-token";

describe("SpeedSMS HTTP transport", () => {
  it("uses the same bounded auth, timeout, and fetch stack for harmless account reads", async () => {
    const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      () => Promise.resolve(Response.json({ status: "success", code: "00" })),
    );
    const result = await executeSpeedSmsHttp({
      url: "https://api.speedsms.vn/index.php/user/info",
      accessToken: TOKEN,
      method: "GET",
      timeoutMs: 8_000,
      fetcher,
    });
    expect(result.stage).toBe("RESPONSE_RECEIVED");
    expect(result.response.status).toBe(200);
    expect(result.body).toBe('{"status":"success","code":"00"}');
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBeInstanceOf(URL);
    if (!(url instanceof URL)) throw new Error("expected URL request input");
    expect(url.href).toBe("https://api.speedsms.vn/index.php/user/info");
    expect(init?.method).toBe("GET");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Basic ${btoa(`${TOKEN}:x`)}`);
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
    expect(init?.body).toBeUndefined();
  });

  it("classifies URL rejection before fetch without exposing input material", async () => {
    const fetcher = vi.fn<() => Promise<Response>>();
    let error: unknown;
    try {
      await executeSpeedSmsHttp({ url: "not a URL", accessToken: TOKEN, method: "GET", timeoutMs: 8_000, fetcher });
    } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(SpeedSmsTransportError);
    expect(error).toMatchObject({ telemetry: { stage: "BEFORE_FETCH", errorClass: "URL_ERROR", timeoutTriggered: false } });
    expect(fetcher).not.toHaveBeenCalled();
    expect(`${String(error)}${JSON.stringify(error)}`).not.toContain(TOKEN);
    expect(`${String(error)}${JSON.stringify(error)}`).not.toContain("not a URL");
  });
});
