import assert from 'node:assert/strict';
import test from 'node:test';
import {probePrivateHoIngress} from './greenfield-private-ho-ingress-probe.mjs';

const candidate = {
  founderSession: 'founder-fixture',
  managerSession: 'manager-fixture',
  founderId: 'founder-id',
  centerId: 'center-id',
};

function fixture({
  managerStatus = 403,
  context = {data: {userId: candidate.founderId}},
  centers = {data: [{id: candidate.centerId}]},
} = {}) {
  const expected = [
    ['GET', '/', null, 307],
    ['GET', '/api/bo/centers', null, 401],
    ['POST', '/api/bo/centers', null, 404],
    ['POST', '/api/staff-auth/login', null, 404],
    ['GET', '/api/bo/centers', candidate.managerSession, managerStatus],
    ['GET', '/api/bo/context', candidate.founderSession, 200, context],
    ['GET', '/api/bo/centers', candidate.founderSession, 200, centers],
  ];
  return {
    remaining: () => expected.length,
    async fetch(request) {
      const [method, path, session, status, payload] = expected.shift();
      const url = new URL(request.url);
      assert.equal(url.origin, 'https://ho.pinohouse.art');
      assert.equal(url.pathname, path);
      assert.equal(request.method, method);
      assert.equal(request.headers.get('host'), 'ho.pinohouse.art');
      assert.equal(request.redirect, 'manual');
      assert.equal(request.headers.get('cookie'),
        session && 'pino_staff_password_session=' + session);
      if (method === 'POST') {
        assert.equal(request.headers.get('origin'),
          path === '/api/bo/centers' ? url.origin : 'https://fixture.pino.invalid');
      }
      return new Response(payload === undefined ? null : JSON.stringify(payload), {
        status,
        headers: status === 307 ? {location: url.origin + '/ho/centers'} : {},
      });
    },
  };
}

test('verifies private routing, Founder identity and the single bootstrapped Center', async () => {
  const team = fixture();
  assert.equal((await probePrivateHoIngress(team, candidate)).releaseAuthorized, false);
  assert.equal(team.remaining(), 0);
});

test('rejects Manager access and mismatched or malformed Founder data', async () => {
  await assert.rejects(probePrivateHoIngress(fixture({managerStatus: 200}), candidate), /status/);
  await assert.rejects(probePrivateHoIngress(fixture({context: {data: {}}}), candidate), /identity/);
  for (const centers of [null, {}, {data: [{id: 'other'}]},
    {data: [{id: candidate.centerId}, {id: 'other'}]}]) {
    await assert.rejects(probePrivateHoIngress(fixture({centers}), candidate), /candidate Center/);
  }
});

test('rejects malformed or reused sessions before calling the binding', async () => {
  const team = {async fetch() { assert.fail('Unexpected binding call'); }};
  await assert.rejects(probePrivateHoIngress(team, {
    ...candidate, founderSession: 'fixture; other=1',
  }), /session token/);
  await assert.rejects(probePrivateHoIngress(team, {
    ...candidate, managerSession: candidate.founderSession,
  }), /separate candidate sessions/);
});
