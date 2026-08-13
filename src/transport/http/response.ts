export function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  const init: ResponseInit = headers === undefined ? { status } : { status, headers };
  return Response.json(body, init);
}
