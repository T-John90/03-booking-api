import { createServer } from 'node:http';
import { createApp } from './app.js';
import { BookingStore } from './store.js';

const port = Number(process.env.PORT) || 3000;
const store = new BookingStore({ file: process.env.DATA_FILE || null });
const apiKey = process.env.API_KEY || null;

const server = createServer(createApp({ store, apiKey, log: (line) => console.log(line) }));

server.listen(port, () => {
  console.log(`Booking API listening on http://localhost:${port}`);
  if (!apiKey) console.log('API_KEY is not set: write endpoints are open. Set API_KEY in production.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
