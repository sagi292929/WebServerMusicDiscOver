const elasticsearchUsername = process.env.ELASTICSEARCH_USERNAME || undefined;
const elasticsearchPassword = process.env.ELASTICSEARCH_PASSWORD || undefined;

if (Boolean(elasticsearchUsername) !== Boolean(elasticsearchPassword)) {
  throw new Error(
    "ELASTICSEARCH_USERNAME and ELASTICSEARCH_PASSWORD must be set together"
  );
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  databaseUrl: process.env.DATABASE_URL ?? "file:./dev.db",
  jwtSecret: process.env.JWT_SECRET,
  elasticsearch: {
    node: process.env.ELASTICSEARCH_NODE ?? "http://localhost:9200",
    username: elasticsearchUsername,
    password: elasticsearchPassword,
    searchableFields: ["name"],
  },
  googleApiKey: process.env.GOOGLE_API_KEY,
} as const;

export function validateServerConfig(): void {
  if (
    !config.jwtSecret ||
    Buffer.byteLength(config.jwtSecret, "utf8") < 32 ||
    config.jwtSecret === "replace-with-a-random-secret-at-least-32-bytes-long"
  ) {
    throw new Error("JWT_SECRET must be a random secret of at least 32 bytes");
  }
}
