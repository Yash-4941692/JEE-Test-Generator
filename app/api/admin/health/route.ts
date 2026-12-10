import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/supabase/server";
import { activeModel, candidateModels, configuredModel } from "@/lib/gemini";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  return NextResponse.json({
    isAdmin: auth.isAdmin,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    model: activeModel(),
    modelConfigured: configuredModel(),
    modelCandidates: candidateModels(),
  });
}
