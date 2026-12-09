import { NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";
import type { GraphPayload } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const graph = await runPythonJson<GraphPayload>(["graph", "--json"], 60_000);
    return NextResponse.json(graph);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Graph engine failed" },
      { status: 500 },
    );
  }
}
