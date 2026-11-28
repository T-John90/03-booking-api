import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export const SERVICES = [
  { id: 'discovery-call', name: 'Discovery call', durationMinutes: 30, priceUsd: 0 },
  { id: 'website-review', name: 'Website review', durationMinutes: 60, priceUsd: 120 },
  { id: 'docs-workshop', name: 'Documentation workshop', durationMinutes: 90, priceUsd: 200 },
];

// In-memory booking store with optional JSON-file persistence.
// Swap this class for a database-backed one without touching the HTTP layer.
export class BookingStore {
  constructor({ file = null, seed = [] } = {}) {
    this.file = file;
    this.bookings = new Map();
    const initial = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : seed;
    for (const b of initial) this.bookings.set(b.id, b);
  }

  save() {
    if (this.file) writeFileSync(this.file, JSON.stringify([...this.bookings.values()], null, 2));
  }

  list({ date, status, serviceId } = {}) {
    return [...this.bookings.values()]
      .filter((b) => !date || b.start.slice(0, 10) === date)
      .filter((b) => !status || b.status === status)
      .filter((b) => !serviceId || b.serviceId === serviceId)
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  get(id) {
    return this.bookings.get(id) || null;
  }

  // One calendar: any active booking that overlaps [start, end) is a conflict.
  findConflict(start, end, ignoreId = null) {
    for (const b of this.bookings.values()) {
      if (b.id === ignoreId || b.status === 'cancelled') continue;
      if (new Date(b.start) < end && new Date(b.end) > start) return b;
    }
    return null;
  }

  create(data, now = new Date()) {
    const stamp = now.toISOString();
    const booking = { id: randomUUID(), status: 'pending', notes: '', ...data, createdAt: stamp, updatedAt: stamp };
    this.bookings.set(booking.id, booking);
    this.save();
    return booking;
  }

  update(id, patch, now = new Date()) {
    const current = this.get(id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: now.toISOString() };
    this.bookings.set(id, next);
    this.save();
    return next;
  }

  remove(id) {
    const ok = this.bookings.delete(id);
    if (ok) this.save();
    return ok;
  }
}
