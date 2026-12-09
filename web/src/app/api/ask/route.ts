import { NextRequest, NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";
import type { AskPayload } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let question = "";
  let useLlm = true;
  try {
    const body = await req.json();
    question = String(body.question ?? "").trim();
    useLlm = body.useLlm !== false;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!question) {
    return NextResponse.json({ error: "A question is required" }, { status: 400 });
  }
  const args = ["ask", "--json"];
  if (!useLlm) args.push("--no-llm");
  args.push(question);
  try {
    // Local LLM can take a while on first load.
    const data = await runPythonJson<AskPayload>(args, 180_000);
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Ask failed" },
      { status: 500 },
    );
  }
}
