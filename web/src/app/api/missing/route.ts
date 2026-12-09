import { NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Documents whose source file vanished and await the user's decision. */
export async function GET() {
  try {
    const data = await runPythonJson<{ missing: unknown[] }>(
      ["missing", "list", "--json"],
      30_000,
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Missing list failed" },
      { status: 500 },
    );
  }
}
