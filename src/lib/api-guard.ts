import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isAddress } from "viem";

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 2000;

export function getClientIp(req: NextRequest): string {
  // Prefer Vercel-set single-IP headers before falling back to x-forwarded-for
  const vercelIp = req.headers.get("x-vercel-forwarded-for") || req.headers.get("x-real-ip");
  if (vercelIp) return vercelIp.split(",")[0].trim();
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "127.0.0.1";
}

export function checkRateLimit(
  req: NextRequest,
  keyPrefix: string,
  limit = 30,
  windowMs = 60_000
): { ok: true } | { ok: false; response: NextResponse } {
  const now = Date.now();
  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) buckets.delete(k);
    }
    // Hard FIFO eviction if still over cap under spoofed-IP floods
    while (buckets.size >= MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (!oldestKey) break;
      buckets.delete(oldestKey);
    }
  }

  const key = `${keyPrefix}:${getClientIp(req)}`;
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }
  if (existing.count >= limit) {
    const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Rate limit exceeded. Please wait before retrying.", retryAfterSeconds: retryAfter },
        { status: 429, headers: { "Retry-After": String(retryAfter) } }
      ),
    };
  }
  existing.count += 1;
  return { ok: true };
}

/**
 * Same-origin CSRF protection for state-mutating API endpoints.
 * Rejects cross-site browser requests via Sec-Fetch-Site, Origin, and Referer checks.
 */
export function checkSameOrigin(req: NextRequest): { ok: true } | { ok: false; response: NextResponse } {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 }),
    };
  }

  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");

  if (origin && host) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.host.toLowerCase() !== host.toLowerCase()) {
        return {
          ok: false,
          response: NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 }),
        };
      }
      return { ok: true };
    } catch {
      return {
        ok: false,
        response: NextResponse.json({ error: "Invalid Origin header." }, { status: 403 }),
      };
    }
  }

  if (referer && host) {
    try {
      const refUrl = new URL(referer);
      if (refUrl.host.toLowerCase() !== host.toLowerCase()) {
        return {
          ok: false,
          response: NextResponse.json({ error: "Cross-origin referer rejected." }, { status: 403 }),
        };
      }
    } catch {
      return {
        ok: false,
        response: NextResponse.json({ error: "Invalid Referer header." }, { status: 403 }),
      };
    }
  }

  return { ok: true };
}

export function validateEvmAddress(value: unknown): `0x${string}` | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!isAddress(trimmed)) return null;
  return trimmed as `0x${string}`;
}

export function validateBytes32(value: unknown): `0x${string}` | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(trimmed)) return null;
  return trimmed as `0x${string}`;
}

export function sanitizeErrorMessage(err: unknown, fallback = "Unexpected server error"): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw
    .replace(/0x[a-fA-F0-9]{64}/g, "[REDACTED_HEX]")
    .replace(/https?:\/\/[^\s"'()]+/g, "[REDACTED_URL]")
    .replace(/[A-Za-z]:\\[^\s"']+/g, "[LOCAL_PATH]")
    .replace(/\/(?:var|home|Users|tmp|app|opt|etc)\/[^\s"']+/g, "[SERVER_PATH]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 260 ? `${cleaned.slice(0, 257)}...` : cleaned || fallback;
}

class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.tail;
    this.tail = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export const sponsorTxMutex = new AsyncMutex();
