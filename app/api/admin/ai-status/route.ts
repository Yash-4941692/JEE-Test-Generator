import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { knownProviderIds } from "@/lib/ai/config";
import { providerStatus } from "@/lib/ai";

/**
 * Which AI providers this deployment has, and how they are behaving.
 *
 * Admin-only, because it names the vendors and their failures. It reports only
 * what is safe to repeat: which keys exist, which provider answered last, how
 * long a cool-down has left, and the last error string (already truncated).
 */
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }

  const { providers, order } = providerStatus();
  const configured = new Set(providers.map((provider) => provider.id));

  return NextResponse.json(
    {
      providers,
      order,
      // Named so the admin knows what else they could add, without guessing ids.
      available: knownProviderIds().map((id) => ({ id, configured: configured.has(id) })),
      configured: providers.length,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
