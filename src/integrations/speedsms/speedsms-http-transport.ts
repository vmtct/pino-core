export type SpeedSmsTransportStage = "BEFORE_FETCH" | "FETCH_DISPATCHED" | "FETCH_REJECTED" | "RESPONSE_RECEIVED";
export type SpeedSmsTransportErrorClass = "ABORT" | "TYPE_ERROR" | "URL_ERROR" | "OTHER";

export interface SpeedSmsTransportTelemetry {
  stage: SpeedSmsTransportStage;
  errorClass: SpeedSmsTransportErrorClass;
  timeoutTriggered: boolean;
}

export class SpeedSmsTransportError extends Error {
  constructor(readonly telemetry: SpeedSmsTransportTelemetry) {
    super("SpeedSMS transport failed");
    this.name = "SpeedSmsTransportError";
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function executeSpeedSmsHttp(input: {
  url: string;
  accessToken: string;
  method: "GET" | "POST";
  body?: string;
  timeoutMs: number;
  fetcher?: Fetcher;
  maximumResponseBytes?: number;
}): Promise<{ response: Response; body: string; stage: "RESPONSE_RECEIVED" }> {
  let url: URL;
  try { url = new URL(input.url); }
  catch { transportFailure("BEFORE_FETCH", "URL_ERROR", false); }
  if (url.protocol !== "https:" || url.origin !== "https://api.speedsms.vn" || url.search || url.hash || url.username || url.password) {
    transportFailure("BEFORE_FETCH", "URL_ERROR", false);
  }

  let stage: SpeedSmsTransportStage = "BEFORE_FETCH";
  let timeoutTriggered = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    timeoutTriggered = true;
    controller.abort();
  }, input.timeoutMs);
  try {
    stage = "FETCH_DISPATCHED";
    const response = await (input.fetcher ?? fetch)(url, {
      method: input.method,
      headers: {
        Authorization: `Basic ${btoa(`${input.accessToken}:x`)}`,
        ...(input.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(input.body === undefined ? {} : { body: input.body }),
      signal: controller.signal,
    });
    stage = "RESPONSE_RECEIVED";
    const body = await readBoundedBody(response, input.maximumResponseBytes);
    return { response, body, stage };
  } catch (error) {
    const errorClass = classifyError(error, timeoutTriggered);
    transportFailure(stage === "FETCH_DISPATCHED" ? "FETCH_REJECTED" : stage, errorClass, timeoutTriggered);
  } finally {
    clearTimeout(timeout);
  }
}

function classifyError(error: unknown, timeoutTriggered: boolean): SpeedSmsTransportErrorClass {
  if (timeoutTriggered || (error instanceof DOMException && error.name === "AbortError")) return "ABORT";
  if (error instanceof TypeError) return "TYPE_ERROR";
  return "OTHER";
}

async function readBoundedBody(response: Response, maximumBytes = 16_384): Promise<string> {
  if (!response.body) throw new Error("response body unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximumBytes) throw new Error("response body exceeded bound");
      result += decoder.decode(part.value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function transportFailure(
  stage: SpeedSmsTransportStage,
  errorClass: SpeedSmsTransportErrorClass,
  timeoutTriggered: boolean,
): never {
  throw new SpeedSmsTransportError({ stage, errorClass, timeoutTriggered });
}
