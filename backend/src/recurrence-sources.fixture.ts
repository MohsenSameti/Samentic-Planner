import express from 'express';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DbStore } from './db/store.js';
import { createRouter } from './routes.js';
import { errorHandler } from './middleware.js';

/** Isolated real HTTP fixture for frontend API/composable boundary tests. */
export async function startRecurrenceFixture() {
  const store = new DbStore({ dbPath: ':memory:' });
  const app = express();
  app.use(express.json());
  app.use('/api', createRouter(store));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    store, origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      store.getUnderlyingClient().close();
    },
  };
}
