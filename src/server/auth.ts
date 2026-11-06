import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins/username";
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { accounts, sessions, users, verifications } from "./db/schema";
import { getEnv } from "./env";
import { hashPassword, verifyPassword } from "./passwords";

export const SESSION_DAYS = 7;

function createAuth() {
  const env = getEnv();
  const db = getDb();
  return betterAuth({
    appName: "Mobile Ghar",
    baseURL: env.APP_URL,
    secret: env.AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { users, sessions, accounts, verifications },
    }),
    user: {
      modelName: "users",
      additionalFields: {
        role: { type: "string", input: false, required: true, defaultValue: "staff" },
        active: { type: "boolean", input: false, required: true, defaultValue: true },
      },
    },
    session: {
      modelName: "sessions",
      expiresIn: 60 * 60 * 24 * SESSION_DAYS,
      updateAge: 60 * 60 * 24,
    },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    emailAndPassword: {
      enabled: true,
      // Accounts are created by the admin only (SPEC §3.7).
      disableSignUp: true,
      maxPasswordLength: 128,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
    },
    // Sign-in is rate-limited in the sign-in action, which also covers calls
    // that don't go through Better Auth's HTTP router.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: "mg",
      useSecureCookies: env.APP_URL.startsWith("https://"),
    },
    databaseHooks: {
      session: {
        create: {
          // Deactivated users can't start a session.
          before: async (session) => {
            const [user] = await db
              .select({ active: users.active })
              .from(users)
              .where(eq(users.id, session.userId));
            if (!user?.active) return false;
            return { data: session };
          },
        },
      },
    },
    plugins: [username({ minUsernameLength: 3, maxUsernameLength: 32 }), nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;

declare global {
  var __mobileGharAuth: Auth | undefined;
}

export function getAuth(): Auth {
  globalThis.__mobileGharAuth ??= createAuth();
  return globalThis.__mobileGharAuth;
}
