import assert from 'node:assert/strict';

const origin = 'https://ho.pinohouse.art';

function sessionHeaders(token) {
  assert(typeof token === 'string' && token.length > 0 &&
    !/[\s;,]/.test(token), 'Expected a single issued candidate session token');
  return {cookie: 'pino_staff_password_session=' + token};
}

// Only call a supplied private service binding. Redirects are observed locally.
export async function probePrivateHoIngress(team, {
  founderSession, managerSession, founderId, centerId,
}) {
  assert.equal(typeof team?.fetch, 'function');
  const founderHeaders = sessionHeaders(founderSession);
  const managerHeaders = sessionHeaders(managerSession);
  assert(founderSession !== managerSession, 'Expected separate candidate sessions');
  assert(typeof founderId === 'string' && founderId.trim(), 'Expected a candidate Founder ID');
  assert(typeof centerId === 'string' && centerId.trim(), 'Expected a candidate Center ID');

  async function check(path, expected, options = {}) {
    const headers = new Headers(options.headers);
    headers.set('host', 'ho.pinohouse.art');
    const request = new Request(origin + path, {...options, headers, redirect: 'manual'});
    const response = await team.fetch(request);
    assert.equal(response.status, expected, path + ' status');
    return response;
  }

  const landing = await check('/', 307);
  assert(landing.headers.get('location') === origin + '/ho/centers', 'Unexpected HO landing');
  await check('/api/bo/centers', 401);
  await check('/api/bo/centers', 404, {method: 'POST', headers: {origin}});
  await check('/api/staff-auth/login', 404, {
    method: 'POST', headers: {origin: 'https://fixture.pino.invalid'}, body: '{}',
  });
  await check('/api/bo/centers', 403, {headers: managerHeaders});

  const context = await check('/api/bo/context', 200, {headers: founderHeaders});
  const contextBody = await context.json().catch(() => null);
  assert(contextBody?.data?.userId === founderId, 'Unexpected candidate Founder identity');

  const centers = await check('/api/bo/centers', 200, {headers: founderHeaders});
  const data = (await centers.json().catch(() => null))?.data;
  assert(Array.isArray(data) && data.length === 1 && data[0]?.id === centerId,
    'Expected exactly the bootstrapped candidate Center');

  return {status: 'PRIVATE_HO_INGRESS_CHECKS_PASSED', releaseAuthorized: false};
}
