import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 30;

export type SolutionStorageHealth = {
  /**
   * `verified`      the server's SOLUTION_TOKEN_SECRET is accepted by the database
   * `token_mismatch` it is not, so written solutions would never be kept
   * `no_secret`     the server has no secret configured at all
   * `no_sample`     nothing is stored yet, so there is nothing to test against
   * `unknown`       the probe itself failed
   */
  storage: "verified" | "token_mismatch" | "no_secret" | "no_sample" | "unknown";
  counts: { official: number; confirmed: number; unconfirmed: number };
  checked_id: string | null;
};

/**
 * Answers one question honestly: "will the solution a student reads still be
 * there tomorrow?"
 *
 * The write goes through `store_solution_draft`, which only accepts the token
 * stored in `public.app_config`. Rather than reading that secret anywhere, this
 * route replays a stored solution back through the function: the database
 * answers `exists` when the token it was given is the right one, and `refused`
 * when it is not. A silent mismatch would look exactly like the "solutions
 * regenerate" bug, so it is worth one admin-only check.
 */
export async function GET(request: Request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }
  const client = createAdminClient();

  const empty = { official: 0, confirmed: 0, unconfirmed: 0 };
  const countBy = async (status: string) => {
    const { count, error } = await client
      .from("questions")
      .select("id", { count: "exact", head: true })
      .eq("solution_status", status);
    return error ? 0 : (count ?? 0);
  };

  try {
    const [official, confirmed, unconfirmed] = await Promise.all([
      countBy("official"),
      countBy("ai_confirmed"),
      countBy("ai_unverified"),
    ]);
    const counts = { official, confirmed, unconfirmed };

    const secret = process.env.SOLUTION_TOKEN_SECRET;
    if (!secret) {
      return NextResponse.json({
        storage: "no_secret",
        counts,
        checked_id: null,
      } satisfies SolutionStorageHealth);
    }

    const { data: rows, error: readError } = await client
      .from("questions")
      .select("id,solution_latex,solution_status")
      .in("solution_status", ["ai_unverified", "ai_confirmed", "official"])
      .not("solution_latex", "is", null)
      .neq("solution_latex", "")
      .order("created_at", { ascending: false })
      .limit(40);
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });

    const sample = (rows ?? []).find((row) => String(row.solution_latex ?? "").trim().length >= 20);
    if (!sample) {
      return NextResponse.json({ storage: "no_sample", counts, checked_id: null } satisfies SolutionStorageHealth);
    }

    const text = String(sample.solution_latex).trim();
    const { data: probe, error: probeError } = await client.rpc("store_solution_draft", {
      p_id: String(sample.id),
      p_solution: text,
      p_token: secret,
      p_provider: null,
      p_model: null,
    });

    const outcome = probeError ? "unknown" : String(probe ?? "") === "refused" ? "token_mismatch" : "verified";
    const body: SolutionStorageHealth = {
      storage: outcome as SolutionStorageHealth["storage"],
      counts,
      checked_id: String(sample.id),
    };
    return NextResponse.json(body);
  } catch {
    return NextResponse.json({ storage: "unknown", counts: empty, checked_id: null } satisfies SolutionStorageHealth);
  }
}
