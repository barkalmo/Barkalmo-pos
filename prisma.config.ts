import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Keep generation/builds independent of live database access. Migrations
    // require DATABASE_URL to be explicitly configured in the deployment env.
    url: process.env.DATABASE_URL ?? "postgresql://localhost:5432/barkalmo_build",
  },
});
