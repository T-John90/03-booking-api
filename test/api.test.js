import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { BookingStore } from '../src/store.js';

// Fixed clock: Monday 7 January 2030, 08:00 UTC.
const NOW = new Date('2030-01-07T08:00:00Z');
const KEY = 'test-key';
let server;
let base;
let store;

before(async () => {
  store = new BookingStore();
  server = createServer(createApp({ store, apiKey: KEY, now: () => NOW }));
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => store.bookings.clear());

const api = (path, { method = 'GET', body, key = KEY, headers = {} } = {}) =>
  fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'X-API-Key': key } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });

const valid = (overrides = {}) => ({
  serviceId: 'website-review',
  customerName: 'Ada Lovelace',
  customerEmail: 'Ada@Example.com',
  start: '2030-01-07T10:00:00Z',
  ...overrides,
});

test('health and services', async () => {
  assert.deepEqual(await (await api('/health')).json(), { status: 'ok' });
  const services = await (await api('/api/services')).json();
  assert.equal(services.data.length, 3);
});

test('creates a booking and normalises input', async () => {
  const res = await api('/api/bookings', { method: 'POST', body: valid() });
  assert.equal(res.status, 201);
  const { data } = await res.json();
  assert.equal(data.status, 'pending');
  assert.equal(data.customerEmail, 'ada@example.com');
  assert.equal(data.end, '2030-01-07T11:00:00.000Z');

  const fetched = await (await api(`/api/bookings/${data.id}`)).json();
  assert.equal(fetched.data.id, data.id);
});

test('rejects writes without the API key', async () => {
  const res = await api('/api/bookings', { method: 'POST', body: valid(), key: null });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'UNAUTHORIZED');
  const wrong = await api('/api/bookings', { method: 'POST', body: valid(), key: 'nope' });
  assert.equal(wrong.status, 401);
});

test('returns every validation error at once', async () => {
  const res = await api('/api/bookings', { method: 'POST', body: { serviceId: 'x', customerName: 'A', customerEmail: 'bad', start: 'tomorrow' } });
  assert.equal(res.status, 400);
  const { error } = await res.json();
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.deepEqual(error.details.map((d) => d.field).sort(), ['customerEmail', 'customerName', 'serviceId', 'start']);
});

test('enforces business rules on start time', async () => {
  const cases = {
    '2030-01-12T10:00:00Z': /Monday to Friday/,      // Saturday
    '2030-01-07T10:15:00Z': /30-minute boundary/,
    '2030-01-07T16:30:00Z': /between 9:00 and 17:00/, // 60 min would end at 17:30
    '2030-01-07T07:30:00Z': /between 9:00 and 17:00/,
    '2030-01-04T10:00:00Z': /in the future/,          // Friday before NOW
  };
  for (const [start, pattern] of Object.entries(cases)) {
    const res = await api('/api/bookings', { method: 'POST', body: valid({ start }) });
    assert.equal(res.status, 400, start);
    assert.match((await res.json()).error.details[0].message, pattern, start);
  }
});

test('prevents double booking but allows back-to-back', async () => {
  assert.equal((await api('/api/bookings', { method: 'POST', body: valid() })).status, 201);
  const clash = await api('/api/bookings', { method: 'POST', body: valid({ serviceId: 'discovery-call', start: '2030-01-07T10:30:00Z' }) });
  assert.equal(clash.status, 409);
  assert.equal((await clash.json()).error.code, 'SLOT_TAKEN');
  const adjacent = await api('/api/bookings', { method: 'POST', body: valid({ start: '2030-01-07T11:00:00Z' }) });
  assert.equal(adjacent.status, 201);
});

test('cancelled bookings free the slot and cannot be edited', async () => {
  const { data } = await (await api('/api/bookings', { method: 'POST', body: valid() })).json();
  const cancel = await api(`/api/bookings/${data.id}`, { method: 'PATCH', body: { status: 'cancelled' } });
  assert.equal((await cancel.json()).data.status, 'cancelled');
  assert.equal((await api('/api/bookings', { method: 'POST', body: valid() })).status, 201);
  const edit = await api(`/api/bookings/${data.id}`, { method: 'PATCH', body: { notes: 'hi' } });
  assert.equal(edit.status, 409);
  assert.equal((await edit.json()).error.code, 'INVALID_TRANSITION');
});

test('reschedules with PATCH and recomputes the end', async () => {
  const { data } = await (await api('/api/bookings', { method: 'POST', body: valid() })).json();
  const res = await api(`/api/bookings/${data.id}`, { method: 'PATCH', body: { start: '2030-01-08T14:00:00Z' } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.end, '2030-01-08T15:00:00.000Z');
  const bad = await api(`/api/bookings/${data.id}`, { method: 'PATCH', body: { customerName: 'X' } });
  assert.equal(bad.status, 400);
});

test('lists with filters and pagination', async () => {
  for (const start of ['2030-01-07T13:00:00Z', '2030-01-07T09:00:00Z', '2030-01-08T09:00:00Z']) {
    await api('/api/bookings', { method: 'POST', body: valid({ start }) });
  }
  const day = await (await api('/api/bookings?date=2030-01-07')).json();
  assert.equal(day.total, 2);
  assert.deepEqual(day.data.map((b) => b.start), ['2030-01-07T09:00:00.000Z', '2030-01-07T13:00:00.000Z']);
  const page = await (await api('/api/bookings?limit=1&offset=1')).json();
  assert.equal(page.data.length, 1);
  assert.equal(page.total, 3);
  assert.equal((await api('/api/bookings?limit=0')).status, 400);
  assert.equal((await api('/api/bookings?status=done')).status, 400);
});

test('availability excludes booked and past slots', async () => {
  await api('/api/bookings', { method: 'POST', body: valid() }); // 10:00-11:00
  const { slots } = await (await api('/api/availability?date=2030-01-07&serviceId=website-review')).json();
  assert.equal(slots[0], '2030-01-07T09:00:00.000Z');
  assert.ok(!slots.includes('2030-01-07T09:30:00.000Z'), '09:30-10:30 overlaps');
  assert.ok(!slots.includes('2030-01-07T10:30:00.000Z'));
  assert.ok(slots.includes('2030-01-07T11:00:00.000Z'));
  assert.equal(slots.at(-1), '2030-01-07T16:00:00.000Z');
  const weekend = await (await api('/api/availability?date=2030-01-12&serviceId=website-review')).json();
  assert.deepEqual(weekend.slots, []);
  assert.equal((await api('/api/availability?date=nope')).status, 400);
});

test('deletes a booking', async () => {
  const { data } = await (await api('/api/bookings', { method: 'POST', body: valid() })).json();
  assert.equal((await api(`/api/bookings/${data.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await api(`/api/bookings/${data.id}`)).status, 404);
});

test('protocol errors are clear JSON', async () => {
  assert.equal((await api('/nope')).status, 404);
  const wrongMethod = await api('/api/services', { method: 'DELETE' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET');
  assert.equal((await api('/api/bookings', { method: 'POST', body: '{bad' })).status, 400);
  assert.equal((await api('/api/bookings', { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await api('/api/bookings', { method: 'POST', body: JSON.stringify({ notes: 'x'.repeat(20000) }) })).status, 413);
  const preflight = await api('/api/bookings', { method: 'OPTIONS', key: null });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
});
