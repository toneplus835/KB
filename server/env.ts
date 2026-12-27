import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

// Load .env.local first (used by Vercel CLI / Next.js conventions), then .env.
// override: false ensures host-injected secrets (AI Studio / Vercel) always take precedence.
const root = process.cwd();
for (const filename of ['.env.local', '.env']) {
  const fullPath = path.resolve(root, filename);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

export function getEnvStatus() {
  const isSet = (name: string): boolean => Boolean(process.env[name]?.trim());
  return {
    NEXT_PUBLIC_SUPABASE_URL: isSet('NEXT_PUBLIC_SUPABASE_URL'),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: isSet('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
    SUPABASE_SECRET_KEY: isSet('SUPABASE_SECRET_KEY'),
    GEMINI_API_KEY: isSet('GEMINI_API_KEY'),
  };
}
