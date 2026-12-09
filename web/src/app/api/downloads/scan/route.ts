import { NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Filtered Downloads scan: documents only (installers/zips/junk skipped). */
export async function POST() {
  try {
    const data = await runPythonJson<Record<string, unknown>>(
      ["downloads", "scan", "--json"],
      600_000, // large PDFs can take a while on first scan
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Downloads scan failed" },
      { status: 500 },
    );
  }
}
