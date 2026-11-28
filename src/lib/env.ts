import { z } from "zod";

const schema = z.object({
  MONGODB_URI: z.string().min(1),
  MONGODB_DB_NAME: z.string().min(1).default("mess_management"),
  STORAGE_LIMIT_MB: z.coerce.number().positive().default(512),
  FIREBASE_PROJECT_ID: z.string().min(1),
  FIREBASE_CLIENT_EMAIL: z.string().min(1),
  FIREBASE_PRIVATE_KEY: z.string().min(1),
  ROOT_ADMIN_UID: z.string().min(1),
  ROOT_ADMIN_EMAIL: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  NEXT_PUBLIC_APP_URL: z.string().optional(),
  APP_TIMEZONE: z.string().default("Asia/Dhaka"),
  DEFAULT_CURRENCY: z.string().default("BDT"),
  CRON_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof schema>;
let cached: Env | null = null;

/** Lazy + validated so that `next build` works without secrets, but runtime fails loudly. */
export function env(): Env {
  if (!cached) {
    const r = schema.safeParse(process.env);
    if (!r.success) {
      const keys = r.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid or missing environment variables: ${keys}`);
    }
    cached = r.data;
  }
  return cached;
}
