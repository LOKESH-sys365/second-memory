import { NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";
import type { StatusPayload } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const status = await runPythonJson<StatusPayload>(["status", "--json"], 30_000);
    return NextResponse.json(status);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Status failed" },
      { status: 500 },
    );
  }
}
