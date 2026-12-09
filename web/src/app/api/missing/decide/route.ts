import { NextRequest, NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The ONLY way a document leaves the brain: the user explicitly
 * chooses "remove" or "archive" for a missing-source document.
 */
export async function POST(req: NextRequest) {
  let path = "";
  let decision = "";
  try {
    const body = await req.json();
    path = String(body.path ?? "");
    decision = String(body.decision ?? "");
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!path || (decision !== "remove" && decision !== "archive")) {
    return NextResponse.json(
      { error: "path and decision ('remove'|'archive') are required" },
      { status: 400 },
    );
  }
  try {
    const data = await runPythonJson<Record<string, unknown>>(
      ["missing", decision, "--json", path],
      60_000,
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Decision failed" },
      { status: 500 },
    );
  }
}
