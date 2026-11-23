import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  // SQL migrations live with the rest of the infra; reviewed before merge.
  out: '../infra/supabase/migrations',
  dbCredentials: {
    // Use the DIRECT (non-pooled) connection string for migrations, not the :6543 pooler.
    url: process.env.DATABASE_URL ?? '',
  },
});
