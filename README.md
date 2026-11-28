# Booking API

A REST API for appointment booking, with a full OpenAPI 3.1 specification. Built on Node.js with **zero runtime dependencies**.

**Level 3 of 4** in my portfolio series. Levels 1 and 2 were front-end and tooling; this is a back end with real business rules. Level 4 puts a React app on top of it.

## Features

- **Business rules enforced server-side**: weekdays only, 09:00 to 17:00 UTC, 30-minute slots, no bookings in the past.
- **Conflict detection**: overlapping bookings return `409 SLOT_TAKEN`. Back-to-back bookings are allowed, and cancelled bookings free their slot.
- **Availability search**: `GET /api/availability` returns every free start time for a service on a date.
- **API-key auth** on write routes, using a constant-time comparison.
- **Consistent errors**: every error has the same JSON shape, and validation returns *all* problems at once.
- **Hardened input handling**: 10 KB body limit, Content-Type check, JSON parse errors, 405 responses with an `Allow` header, CORS.
- **Swappable storage**: in-memory by default, optional JSON-file persistence, all behind one `BookingStore` class.
- **Tested**: 12 integration tests run against a real HTTP server with a fixed clock.

## Quick start

```bash
npm start                                  # http://localhost:3000, write routes open
API_KEY=secret DATA_FILE=data/bookings.json npm start   # with auth and persistence
npm test
```

On Windows PowerShell: `$env:API_KEY="secret"; npm start`.

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | | Health check |
| GET | `/api/services` | | Bookable services |
| GET | `/api/availability?date=&serviceId=` | | Free start times |
| GET | `/api/bookings?date=&status=&serviceId=&limit=&offset=` | | List bookings |
| POST | `/api/bookings` | key | Create a booking |
| GET | `/api/bookings/{id}` | | Get one booking |
| PATCH | `/api/bookings/{id}` | key | Confirm, cancel, add notes, reschedule |
| DELETE | `/api/bookings/{id}` | key | Delete a booking |

The full contract, with every field and response, is in [`openapi.yaml`](openapi.yaml). Paste it into [editor.swagger.io](https://editor.swagger.io) to browse it interactively.

## Example

```bash
curl -X POST http://localhost:3000/api/bookings \
  -H "Content-Type: application/json" -H "X-API-Key: secret" \
  -d '{"serviceId":"website-review","customerName":"Ada Lovelace","customerEmail":"ada@example.com","start":"2030-01-07T10:00:00Z"}'
```

```json
{
  "data": {
    "id": "5b0c...",
    "status": "pending",
    "serviceId": "website-review",
    "customerName": "Ada Lovelace",
    "customerEmail": "ada@example.com",
    "start": "2030-01-07T10:00:00.000Z",
    "end": "2030-01-07T11:00:00.000Z",
    "notes": "",
    "createdAt": "...",
    "updatedAt": "..."
  }
}
```

### Error format

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Booking is invalid",
    "details": [
      { "field": "customerEmail", "message": "Must be a valid email address" },
      { "field": "start", "message": "Bookings are only available Monday to Friday" }
    ]
  }
}
```

| Code | Status | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Input broke a rule. See `details` |
| `INVALID_JSON` | 400 | Body is not valid JSON |
| `UNAUTHORIZED` | 401 | Missing or wrong `X-API-Key` |
| `NOT_FOUND` | 404 | Unknown route or booking id |
| `METHOD_NOT_ALLOWED` | 405 | Wrong HTTP method. See the `Allow` header |
| `SLOT_TAKEN` | 409 | Overlaps an active booking |
| `INVALID_TRANSITION` | 409 | Tried to change a cancelled booking |
| `PAYLOAD_TOO_LARGE` | 413 | Body over 10 KB |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Body is not `application/json` |

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on |
| `API_KEY` | unset | Required `X-API-Key` for writes. If unset, writes are open (development only) |
| `DATA_FILE` | unset | JSON file to persist bookings. If unset, data is in memory |

## Project structure

| File | Role |
| --- | --- |
| `src/app.js` | Router, request handling, error mapping, route handlers |
| `src/validate.js` | Input validation and booking rules |
| `src/store.js` | Services list and the `BookingStore` |
| `src/server.js` | Process entry point, env config, graceful shutdown |
| `test/api.test.js` | Integration tests over HTTP |
| `openapi.yaml` | API contract |

## License

MIT
