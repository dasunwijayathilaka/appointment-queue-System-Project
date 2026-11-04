import { createApp } from './app';
import { config } from './config';

const app = createApp();
const server = app.listen(config.port, '127.0.0.1', () => {
  console.log(`appointment-queue listening on http://127.0.0.1:${config.port} (${config.nodeEnv})`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
