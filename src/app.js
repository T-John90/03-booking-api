import { timingSafeEqual } from 'node:crypto';
import { SERVICES } from './store.js';
import {
  validateCreate, validatePatch, checkSlot, ISO_DATE, STATUSES,
  OPEN_HOUR_UTC, CLOSE_HOUR_UTC, SLOT_MINUTES,
} from './validate.js';

const MAX_BODY_BYTES = 10 * 1024;

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function send(res, status, body) {
  if (status === 204) { res.writeHead(204); res.end(); return; }
  const json = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(json) });
  res.end(json);
}

async function readJson(req) {
  const type = req.headers['content-type'] || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', `Body must be under ${MAX_BODY_BYTES} bytes`);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
}

function keysMatch(given, expected) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function intParam(value, fallback, min, max, name) {
  if (value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid query parameter', [{ field: name, message: `Must be an integer from ${min} to ${max}` }]);
  }
  return n;
}

export function createApp({ store, apiKey = null, now = () => new Date(), services = SERVICES, log = () => {} } = {}) {
  const requireKey = (req) => {
    if (apiKey && !keysMatch(req.headers['x-api-key'], apiKey)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'A valid X-API-Key header is required for this request');
    }
  };
  const findBooking = (id) => {
    const booking = store.get(id);
    if (!booking) throw new HttpError(404, 'NOT_FOUND', `No booking with id ${id}`);
    return booking;
  };
  const assertNoConflict = (start, end, ignoreId) => {
    const clash = store.findConflict(new Date(start), new Date(end), ignoreId);
    if (clash) throw new HttpError(409, 'SLOT_TAKEN', 'That time overlaps an existing booking', [{ field: 'start', message: `Overlaps booking ${clash.id} (${clash.start} to ${clash.end})` }]);
  };

  const routes = [
    ['GET', /^\/health$/, () => [200, { status: 'ok' }]],

    ['GET', /^\/api\/services$/, () => [200, { data: services }]],

    ['GET', /^\/api\/availability$/, (req, { query }) => {
      const date = query.get('date');
      const serviceId = query.get('serviceId');
      const service = services.find((s) => s.id === serviceId);
      const errors = [];
      if (!date || !ISO_DATE.test(date) || Number.isNaN(Date.parse(date))) errors.push({ field: 'date', message: 'Must be a date in YYYY-MM-DD format' });
      if (!service) errors.push({ field: 'serviceId', message: `Must be one of: ${services.map((s) => s.id).join(', ')}` });
      if (errors.length) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid query parameters', errors);

      const slots = [];
      const dayStart = Date.parse(`${date}T00:00:00Z`);
      for (let m = OPEN_HOUR_UTC * 60; m + service.durationMinutes <= CLOSE_HOUR_UTC * 60; m += SLOT_MINUTES) {
        const start = new Date(dayStart + m * 60_000);
        const end = new Date(start.getTime() + service.durationMinutes * 60_000);
        if (!checkSlot(start, service.durationMinutes, now()) && !store.findConflict(start, end)) slots.push(start.toISOString());
      }
      return [200, { date, serviceId, durationMinutes: service.durationMinutes, slots }];
    }],

    ['GET', /^\/api\/bookings$/, (req, { query }) => {
      const status = query.get('status');
      const date = query.get('date');
      if (status && !STATUSES.includes(status)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid query parameter', [{ field: 'status', message: `Must be one of: ${STATUSES.join(', ')}` }]);
      if (date && !ISO_DATE.test(date)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid query parameter', [{ field: 'date', message: 'Must be YYYY-MM-DD' }]);
      const limit = intParam(query.get('limit'), 50, 1, 100, 'limit');
      const offset = intParam(query.get('offset'), 0, 0, 1_000_000, 'offset');
      const all = store.list({ status, date, serviceId: query.get('serviceId') });
      return [200, { data: all.slice(offset, offset + limit), total: all.length, limit, offset }];
    }],

    ['POST', /^\/api\/bookings$/, async (req) => {
      requireKey(req);
      const { errors, value } = validateCreate(await readJson(req), services, now());
      if (errors.length) throw new HttpError(400, 'VALIDATION_ERROR', 'Booking is invalid', errors);
      assertNoConflict(value.start, value.end);
      return [201, { data: store.create(value, now()) }];
    }],

    ['GET', /^\/api\/bookings\/(?<id>[\w-]+)$/, (req, { params }) => [200, { data: findBooking(params.id) }]],

    ['PATCH', /^\/api\/bookings\/(?<id>[\w-]+)$/, async (req, { params }) => {
      requireKey(req);
      const booking = findBooking(params.id);
      const body = await readJson(req);
      const { errors, value } = validatePatch(body, booking, services, now());
      if (errors.length) throw new HttpError(400, 'VALIDATION_ERROR', 'Update is invalid', errors);
      if (booking.status === 'cancelled') throw new HttpError(409, 'INVALID_TRANSITION', 'A cancelled booking cannot be changed. Create a new booking instead.');
      if (value.start) assertNoConflict(value.start, value.end, booking.id);
      return [200, { data: store.update(booking.id, value, now()) }];
    }],

    ['DELETE', /^\/api\/bookings\/(?<id>[\w-]+)$/, (req, { params }) => {
      requireKey(req);
      findBooking(params.id);
      store.remove(params.id);
      return [204];
    }],
  ];

  return async function handler(req, res) {
    const started = Date.now();
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    try {
      if (req.method === 'OPTIONS') { send(res, 204); return; }
      const url = new URL(req.url, 'http://localhost');
      const matches = routes.filter(([, pattern]) => pattern.test(url.pathname));
      if (!matches.length) throw new HttpError(404, 'NOT_FOUND', `No route for ${url.pathname}`);
      const route = matches.find(([method]) => method === req.method);
      if (!route) {
        res.setHeader('Allow', matches.map(([m]) => m).join(', '));
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', `${req.method} is not allowed on ${url.pathname}`);
      }
      const params = url.pathname.match(route[1]).groups || {};
      const [status, body] = await route[2](req, { params, query: url.searchParams });
      send(res, status, body);
    } catch (err) {
      if (err instanceof HttpError) {
        send(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
      } else {
        log(`Unhandled error: ${err.stack || err}`);
        send(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
      }
    } finally {
      log(`${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`);
    }
  };
}
