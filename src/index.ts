import { handleRequest } from "./app/create-app";
import { WorkerEntrypoint } from "cloudflare:workers";
import { executeFounderRequest, type FounderRequest, type FounderResponse } from "./transport/founder/founder-transport";
import type { FounderActorContext } from "./app/request-context";

export default {
  async fetch(request, env): Promise<Response> {
    return handleRequest(request, env);
  },
} satisfies ExportedHandler<Env>;

export class FounderControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: FounderRequest, actor: FounderActorContext): Promise<FounderResponse> {
    return executeFounderRequest(this.env, request, actor);
  }
}

