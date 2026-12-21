// One JSON line per event on stdout/stderr (journald / pm2 keep them). Secrets are
// scrubbed: any value under a key that looks like a secret, and the configured
// key/secret/token strings wherever they appear.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
export type Level = keyof typeof LEVELS;

const SECRET_KEY = /(secret|appkey|app_key|token|authorization|password)/i;
const secrets = new Set<string>();

/** Registers a value that must never appear in a log line (app key, secret, token). */
export function redact(value: string | null | undefined) {
  if (value && value.length >= 6) secrets.add(value);
}

export function scrub(v: unknown, depth = 0): unknown {
  if (typeof v === "string") {
    let s = v;
    for (const x of secrets) if (s.includes(x)) s = s.split(x).join("***");
    return s;
  }
  if (!v || typeof v !== "object" || depth > 5) return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? "***" : scrub(x, depth + 1)]));
}

export type Logger = Record<Level, (msg: string, data?: Record<string, unknown>) => void>;

export function createLogger(level: Level = "info", base: Record<string, unknown> = {}): Logger {
  const at = (l: Level) => (msg: string, data?: Record<string, unknown>) => {
    if (LEVELS[l] < LEVELS[level]) return;
    const line = JSON.stringify(scrub({ t: new Date().toISOString(), level: l, msg, ...base, ...(data ?? {}) }));
    (l === "error" || l === "warn" ? process.stderr : process.stdout).write(line + "\n");
  };
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}
