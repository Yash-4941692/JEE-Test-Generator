import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { knownProviderIds, sidelinedReasons } from "@/lib/ai/config";
import { getAiHealthSummary, probeProviders } from "@/lib/ai";

/**
 * Which AI providers this deployment has, and how they are behaving.
 *
 * Admin-only, because it names the vendors and their failures. It reports only
 * what is safe to repeat: which keys exist, which provider answered last, how
 * long a cool-down has left, when it is expected to reset, and the last error
 * string (already truncated).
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
  const probes = wantsProbe ? await probeProviders() : undefined;

  const { providers, order, restart } = await getAiHealthSummary();

  const configured = new Set(providers.map((provider) => provider.id));

  return NextResponse.json(
    {
      providers,
      order,
      restart,
      // Named so the admin knows what else they could add, without guessing ids.
      available: knownProviderIds().map((id) => ({ id, configured: configured.has(id) })),
      // And why a provider with a key still is not being tried: "I paid for that,
      // why is it silent" is a fair question, and the answer belongs here.
      sidelined: sidelinedReasons(),
      configured: providers.length,
      ...(probes ? { probes } : {}),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
