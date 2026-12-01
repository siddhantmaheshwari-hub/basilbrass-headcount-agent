/** Central env access. Never log these values. */
export const env = {
  get gmailUser() { return (process.env.GMAIL_USER ?? "").trim().toLowerCase(); },
  get gmailAppPassword() { return (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, ""); },
  get geminiApiKey() { return process.env.GEMINI_API_KEY ?? ""; },
  get geminiModel() { return process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite"; },
  get cronSecret() { return process.env.CRON_SECRET ?? ""; },
  get accessCode() { return process.env.APP_ACCESS_CODE ?? ""; },
  get baseUrl() { return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, ""); },
  get timezone() { return process.env.TIMEZONE || "Asia/Kolkata"; },
};

export function missingEnv(): string[] {
  const keys = ["DATABASE_URL", "GEMINI_API_KEY", "GMAIL_USER", "GMAIL_APP_PASSWORD", "CRON_SECRET", "APP_ACCESS_CODE"];
  return keys.filter((k) => !process.env[k]);
}
