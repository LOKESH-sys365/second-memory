import { NextRequest, NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";
import type { SourceHit } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (!q) return NextResponse.json({ query: q, hits: [] });
  const limitRaw = Number(req.nextUrl.searchParams.get("limit") ?? "8");
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 8, 1), 20);
  try {
    const data = await runPythonJson<{ query: string; hits: SourceHit[] }>(
      ["search", "--json", "--limit", String(limit), q],
      60_000,
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Search failed" },
      { status: 500 },
    );
  }
}
