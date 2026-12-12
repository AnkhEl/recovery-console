import { buildApp } from "./app";
import { config } from "./config";
import { createDatabase } from "./db";
import { migrate } from "./migrate";

const db = createDatabase(config.databaseUrl);
await migrate(db);
const app = await buildApp(db);
await app.listen({ host: config.host, port: config.port });
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
