// Server half of opencode-kimi-quota. Runs inside the OpenCode server (Bun).
// Credentials are resolved via ctx.integration (or auth.json / env fallback) and NEVER
// returned over RPC — only sanitized quota percentages and reset timestamps leave this file.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Rpc } from "@opencode/plugin/rpc";

const RPC_ID = "kimi-quota";
const PLUGIN_ID = "opencode-kimi-quota";
const CACHE_TTL_MS = 25_000;
const TIMEOUT_MS = 8_000;
const FIXED_POINT_CENTS = 1_000_000;

const PROVIDERS = [
  { id: "kimi-code-plan-global", baseUrl: "https://api.kimi.ai/coding/v1" },
  { id: "kimi-code-plan-cn", baseUrl: "https://api.kimi.com/coding/v1" },
];

function passthroughSchema() {
  return {
    "~standard": {
      version: 1,
      vendor: PLUGIN_ID,
      validate(value) {
        return { value: value === undefined || value === null ? {} : value };
      },
    },
  };
}

function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v) {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function clampPct(n) {
  return Math.min(100, Math.max(0, Math.round(n * 10) / 10));
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function localClock(date, withSeconds) {
  const pad = (x) => String(x).padStart(2, "0");
  const base = pad(date.getHours()) + ":" + pad(date.getMinutes());
  return withSeconds ? base + ":" + pad(date.getSeconds()) : base;
}

function formatLocalClockIso(iso, withSeconds) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return localClock(new Date(ts), withSeconds);
}

function formatLocalResetDate(iso) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const d = new Date(ts);
  return MONTH_SHORT[d.getMonth()] + " " + d.getDate() + ", " + localClock(d, false);
}

function parseWindow(raw) {
  if (!isRecord(raw)) return null;
  const ratio = num(raw.used_ratio);
  if (ratio === undefined) return null;
  const usedPercent = clampPct(Math.max(0, ratio) * 100);
  const resetsAt = typeof raw.reset_time === "string" && raw.reset_time.length > 0 ? raw.reset_time : null;
  return {
    usedPercent,
    remainingPercent: Math.round((100 - usedPercent) * 10) / 10,
    resetsAt,
    resetsAtLocal: resetsAt ? formatLocalClockIso(resetsAt, false) : null,
    resetsLocalDateTime: resetsAt ? formatLocalResetDate(resetsAt) : null,
  };
}

function parseExtra(raw) {
  if (!isRecord(raw) || !isRecord(raw.balance) || raw.balance.type !== "BOOSTER") return null;
  const amountLeft = num(raw.balance.amountLeft);
  if (amountLeft === undefined) return null;
  const monthlyUsed = isRecord(raw.monthlyUsed) ? num(raw.monthlyUsed.priceInCents) : 0;
  const currency = (isRecord(raw.monthlyUsed) && typeof raw.monthlyUsed.currency === "string" && raw.monthlyUsed.currency) || "USD";
  return {
    balance: (Math.max(0, Math.round(amountLeft / FIXED_POINT_CENTS)) / 100).toFixed(2) + " " + currency,
    usedThisMonth: (Math.max(0, Math.round((monthlyUsed || 0) / FIXED_POINT_CENTS)) / 100).toFixed(2) + " " + currency,
  };
}

async function resolveViaIntegration(integration) {
  if (!integration || !integration.connection) return null;
  const { active, resolve } = integration.connection;
  if (typeof active !== "function" || typeof resolve !== "function") return null;

  for (const p of PROVIDERS) {
    try {
      const conn = await active.call(integration.connection, p.id);
      if (!conn || conn.type !== "credential") continue;
      const cred = await resolve.call(integration.connection, conn);
      if (!isRecord(cred)) continue;
      const token = [cred.key, cred.apiKey, cred.token, cred.access].find((t) => typeof t === "string" && t.length > 0);
      if (token) {
        return {
          token,
          baseUrl: (process.env.KIMI_CODE_BASE_URL || p.baseUrl).replace(/\/+$/, ""),
          providerId: p.id,
        };
      }
    } catch {
      // try next provider
    }
  }
  return null;
}

async function resolveFallback() {
  if (typeof process.env.KIMI_API_KEY === "string" && process.env.KIMI_API_KEY.length > 0) {
    const baseUrl = (process.env.KIMI_CODE_BASE_URL || PROVIDERS[0].baseUrl).replace(/\/+$/, "");
    return { token: process.env.KIMI_API_KEY, baseUrl, providerId: PROVIDERS[0].id };
  }
  try {
    const authPath = join(homedir(), ".local", "share", "opencode", "auth.json");
    const parsed = JSON.parse(await readFile(authPath, "utf8"));
    for (const p of PROVIDERS) {
      const entry = isRecord(parsed) ? parsed[p.id] : null;
      if (isRecord(entry) && typeof entry.key === "string" && entry.key.length > 0) {
        return {
          token: entry.key,
          baseUrl: (process.env.KIMI_CODE_BASE_URL || p.baseUrl).replace(/\/+$/, ""),
          providerId: p.id,
        };
      }
    }
  } catch {
    // no auth.json
  }
  return null;
}

async function fetchJson(url, token) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error("Kimi rejected credentials (HTTP " + res.status + ")");
    throw new Error("Kimi API returned HTTP " + res.status);
  }
  return res.json();
}

export default {
  id: PLUGIN_ID,
  async setup(ctx) {
    const integration = ctx && ctx.integration ? ctx.integration : null;
    let cache = { at: 0, data: null };

    async function loadUsage(force) {
      const now = Date.now();
      if (!force && cache.data && now - cache.at < CACHE_TTL_MS) {
        return { ...cache.data, cached: true };
      }

      try {
        const auth = (await resolveViaIntegration(integration)) || (await resolveFallback());
        if (!auth) {
          throw new Error("Kimi is not connected (run /connect → Kimi For Coding)");
        }

        const [usageRes, meRes] = await Promise.allSettled([
          fetchJson(`${auth.baseUrl}/usages`, auth.token),
          fetchJson(`${auth.baseUrl}/me`, auth.token),
        ]);
        if (usageRes.status === "rejected") throw usageRes.reason;

        const payload = usageRes.value;
        const usages = isRecord(payload) && isRecord(payload.usages) ? payload.usages : {};
        const me = meRes.status === "fulfilled" && isRecord(meRes.value) ? meRes.value : {};
        const monthPrimary = parseWindow(usages.limit_month_code) || parseWindow(usages.limit_month_total);

        const snapshot = {
          ok: true,
          providerId: auth.providerId,
          plan: typeof me.user_level_name === "string" ? me.user_level_name : "Kimi",
          region: me.region === "REGION_OVERSEA" ? "Global" : me.region === "REGION_MAINLAND" ? "CN" : "",
          fetchedAt: new Date().toISOString(),
          fetchedAtLocal: localClock(new Date(), true),
          fiveHour: parseWindow(usages.limit_5h),
          week: parseWindow(usages.limit_7d),
          month: monthPrimary,
          extra: parseExtra(isRecord(payload) ? payload.boosterWallet : null),
          stale: false,
          error: null,
        };
        cache = { at: Date.now(), data: snapshot };
        return { ...snapshot, cached: false };
      } catch (err) {
        const message = err && err.message ? String(err.message) : "Failed to fetch Kimi quota";
        if (cache.data) {
          return { ...cache.data, stale: true, error: message, cached: false };
        }
        return {
          ok: false,
          providerId: "kimi-code-plan-global",
          plan: "Kimi",
          region: "",
          fetchedAt: new Date().toISOString(),
          fiveHour: null,
          week: null,
          month: null,
          extra: null,
          stale: false,
          error: message,
        };
      }
    }

    const definition = Rpc.define({
      id: RPC_ID,
      methods: {
        get: { input: passthroughSchema(), output: passthroughSchema() },
      },
      events: {},
    });

    const handle = await ctx.rpc.register(definition, {
      get: async (input) => {
        const force = isRecord(input) && input.refresh === true;
        return loadUsage(force);
      },
    });

    return async () => {
      try {
        if (handle && typeof handle.dispose === "function") await handle.dispose();
      } catch {
        // host is disposing
      }
    };
  },
};
