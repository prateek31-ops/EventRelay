
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rootEnv = fileURLToPath(
    new URL("../.env", import.meta.url)
);

const backendEnv = fileURLToPath(
    new URL("../backend/.env", import.meta.url)
);

if (existsSync(rootEnv) && existsSync(backendEnv)) {
    console.log("Environment files already exist.");
    console.log("No credentials were modified.");
    process.exit(0);
}

if (existsSync(rootEnv) || existsSync(backendEnv)) {
    console.error("Incomplete environment configuration.");
    console.error("Existing credentials will not be overwritten.");
    process.exit(1);
}

const password = randomBytes(16).toString("hex");
const apiKey = randomBytes(32).toString("hex");
const webhookSecret = randomBytes(32).toString("hex");

writeFileSync(
    rootEnv,
    `POSTGRES_PASSWORD=${password}\n`,
    { flag: "wx", mode: 0o600 }
);

writeFileSync(
    backendEnv,
    [
        `DATABASE_URL="postgresql://eventrelay:${password}@127.0.0.1:5432/eventrelay?schema=public"`,
        "REDIS_HOST=127.0.0.1",
        "REDIS_PORT=6379",
        `EVENTRELAY_API_KEY=${apiKey}`,
        `WEBHOOK_SECRET=${webhookSecret}`,
        ""
    ].join("\n"),
    { flag: "wx", mode: 0o600 }
);

console.log("Environment setup completed successfully.");
console.log("Created .env and backend/.env");
console.log("EventRelay is ready for Docker startup.");
