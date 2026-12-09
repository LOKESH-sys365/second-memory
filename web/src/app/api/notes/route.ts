import { NextRequest, NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let title = "";
  let text = "";
  try {
    const body = await req.json();
    title = String(body.title ?? "").trim();
    text = String(body.text ?? "").trim();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!title || !text) {
    return NextResponse.json({ error: "Title and text are required" }, { status: 400 });
  }
  try {
    const data = await runPythonJson<{ saved: string; stats: unknown }>(
      ["add", "--json", title, "--text", text],
      60_000,
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not save note" },
      { status: 500 },
    );
  }
}
