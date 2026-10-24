import { expect, it, vi } from "vitest";
import { createParentOtpDeliveryAdapter } from "../src/integrations/parent-otp/parent-otp-provider-composition";
import { createRequestContext } from "../src/app/request-context";
import type { ParentOtpDelivery } from "../src/modules/identity/domain/parent-auth";
for (const provider of ["speedsms", "zalo", undefined]) {
 it(`staging rejects ${provider ?? 'unset'} delivery before DB or network, even with provider credentials`, async () => {
  const fetcher=vi.fn();
  const db=new Proxy({}, {get(){throw new Error('unexpected DB access');}}) as D1Database;
  const adapter=createParentOtpDeliveryAdapter({db,context:createRequestContext('staging'),config:{provider,speedSmsAccessToken:'synthetic-test-only'},fetcher});
  await expect(adapter.deliver({} as ParentOtpDelivery)).rejects.toThrow('unavailable');
  expect(fetcher).not.toHaveBeenCalled();
 });
}
