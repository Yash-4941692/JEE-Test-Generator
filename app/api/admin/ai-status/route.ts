import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { knownProviderIds, sidelinedReasons } from "@/lib/ai/config";
import { probeProviders, providerStatus } from "@/lib/ai";
import { loadSharedHealth } from "@/lib/ai/health";

/**
 * Which AI providers this deployment has, and how they are behaving.
 *
 * Admin-only, because it names the vendors and their failures. It reports only
 * what is safe to repeat: which keys exist, which provider answered last, how
 * long a cool-down has left, and the last error string (already truncated).
 *
 * `?probe=1` additionally asks every provider the smallest possible question and
 * returns the vendor's own answer, so "configured" can be told apart from
 * "working" — a distinction that cost a day of failures when Groq retired the
 * Llama ids and OpenRouter silently refused its free models.
 */
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }

  const url = new URL(request.url);
  const wantsProbe = url.searchParams.get("probe") === "1";

  const { providers: memoryProviders, order } = providerStatus();

  // "Ready" used to mean "a key exists, and this particular lambda had not been
  // told otherwise". The shared table knows what every other instance learned,
  // so a provider that refused the account a minute ago reads as resting here
  // too — the card should not say ready while every solution is failing.
  const shared = await loadSharedHealth();
  const now = Date.now();
  const providers = memoryProviders.map((provider) => {
    const known = shared.get(provider.id);
    if (!known) return provider;
    const coolingUntil = Math.max(now + provider.cooldownSeconds * 1000, known.coolingUntil);
    const cooling = coolingUntil > now;
    return {
      ...provider,
      cooling,
      cooldownSeconds: cooling ? Math.ceil((coolingUntil - now) / 1000) : 0,
      lastError: provider.lastError ?? known.lastError,
      lastOkAt: provider.lastOkAt ?? (known.lastOkAt || null),
      strikes: Math.max(provider.strikes, known.strikes),
      demoted: Math.max(provider.strikes, known.strikes) >= 10,
    };
  });

  const configured = new Set(providers.map((provider) => provider.id));

  return NextResponse.json(
    {
      providers,
      order,
      // Named so the admin knows what else they could add, without guessing ids.
      available: knownProviderIds().map((id) => ({ id, configured: configured.has(id) })),
      // And why a provider with a key still is not being tried: "I paid for that,
      // why is it silent" is a fair question, and the answer belongs here.
      sidelined: sidelinedReasons(),
      configured: providers.length,
      ...(wantsProbe ? { probes: await probeProviders() } : {}),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
