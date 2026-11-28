export const OPEN_HOUR_UTC = 9;
export const CLOSE_HOUR_UTC = 17;
export const SLOT_MINUTES = 30;
export const STATUSES = ['pending', 'confirmed', 'cancelled'];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isString = (v) => typeof v === 'string';

// Checks that a start time is a bookable slot for the given service.
// Returns an error message, or null when the slot is valid.
export function checkSlot(start, durationMinutes, now) {
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const day = start.getUTCDay();
  if (day === 0 || day === 6) return 'Bookings are only available Monday to Friday';
  if (start.getUTCMinutes() % SLOT_MINUTES !== 0 || start.getUTCSeconds() || start.getUTCMilliseconds()) {
    return `Start time must be on a ${SLOT_MINUTES}-minute boundary`;
  }
  const open = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate(), OPEN_HOUR_UTC);
  const close = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate(), CLOSE_HOUR_UTC);
  if (start.getTime() < open || end.getTime() > close) {
    return `Booking must fall between ${OPEN_HOUR_UTC}:00 and ${CLOSE_HOUR_UTC}:00 UTC`;
  }
  if (start <= now) return 'Start time must be in the future';
  return null;
}

function parseStart(value, errors) {
  if (!isString(value) || !ISO_DATETIME.test(value) || Number.isNaN(Date.parse(value))) {
    errors.push({ field: 'start', message: 'Must be an ISO 8601 date-time with a timezone, e.g. 2030-01-07T10:00:00Z' });
    return null;
  }
  return new Date(value);
}

export function validateCreate(body, services, now) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: [{ field: 'body', message: 'Request body must be a JSON object' }] };
  }
  const service = services.find((s) => s.id === body.serviceId);
  if (!service) errors.push({ field: 'serviceId', message: `Must be one of: ${services.map((s) => s.id).join(', ')}` });

  const name = isString(body.customerName) ? body.customerName.trim() : '';
  if (name.length < 2 || name.length > 100) errors.push({ field: 'customerName', message: 'Must be 2 to 100 characters' });

  const email = isString(body.customerEmail) ? body.customerEmail.trim().toLowerCase() : '';
  if (!EMAIL.test(email)) errors.push({ field: 'customerEmail', message: 'Must be a valid email address' });

  if (body.notes !== undefined && (!isString(body.notes) || body.notes.length > 500)) {
    errors.push({ field: 'notes', message: 'Must be a string of at most 500 characters' });
  }

  const start = parseStart(body.start, errors);
  if (start && service) {
    const slotError = checkSlot(start, service.durationMinutes, now);
    if (slotError) errors.push({ field: 'start', message: slotError });
  }

  if (errors.length) return { errors };
  const end = new Date(start.getTime() + service.durationMinutes * 60_000);
  return {
    errors,
    value: {
      serviceId: service.id,
      customerName: name,
      customerEmail: email,
      notes: body.notes ? body.notes.trim() : '',
      start: start.toISOString(),
      end: end.toISOString(),
    },
  };
}

const PATCHABLE = ['status', 'notes', 'start'];

export function validatePatch(body, booking, services, now) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: [{ field: 'body', message: 'Request body must be a JSON object' }] };
  }
  const unknown = Object.keys(body).filter((k) => !PATCHABLE.includes(k));
  if (unknown.length) errors.push({ field: unknown.join(', '), message: `Only ${PATCHABLE.join(', ')} can be changed` });
  if (!Object.keys(body).length) errors.push({ field: 'body', message: 'Provide at least one field to change' });

  const value = {};
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) errors.push({ field: 'status', message: `Must be one of: ${STATUSES.join(', ')}` });
    else value.status = body.status;
  }
  if (body.notes !== undefined) {
    if (!isString(body.notes) || body.notes.length > 500) errors.push({ field: 'notes', message: 'Must be a string of at most 500 characters' });
    else value.notes = body.notes.trim();
  }
  if (body.start !== undefined) {
    const start = parseStart(body.start, errors);
    const service = services.find((s) => s.id === booking.serviceId);
    if (start) {
      const slotError = checkSlot(start, service.durationMinutes, now);
      if (slotError) errors.push({ field: 'start', message: slotError });
      else {
        value.start = start.toISOString();
        value.end = new Date(start.getTime() + service.durationMinutes * 60_000).toISOString();
      }
    }
  }
  return { errors, value };
}
