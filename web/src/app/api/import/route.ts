import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { runPythonJson } from "@/lib/python";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SUPPORTED = new Set([".md", ".markdown", ".txt", ".pdf"]);

export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
  }
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  const usable = files.filter((f) => SUPPORTED.has(path.extname(f.name).toLowerCase()));
  if (usable.length === 0) {
    return NextResponse.json(
      { error: "No supported files (.md, .txt, .pdf) in the upload" },
      { status: 400 },
    );
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), "second-brain-import-"));
  try {
    const seen = new Map<string, number>();
    for (const file of usable) {
      const safe = path
        .basename(file.name)
        .replace(/[<>:"|?*]/g, "_")
        .trim() || "upload.txt";
      const count = (seen.get(safe) ?? 0) + 1;
      seen.set(safe, count);
      const name =
        count > 1
          ? `${path.parse(safe).name}-${count}${path.extname(safe)}`
          : safe;
      await writeFile(path.join(tmp, name), Buffer.from(await file.arrayBuffer()));
    }
    const data = await runPythonJson<{ imported: string[]; stats: unknown }>(
      ["import", "--json", tmp],
      120_000,
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Import failed" },
      { status: 500 },
    );
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
