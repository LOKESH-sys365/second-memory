import BrainApp from "@/components/BrainApp";
import { runPythonJson } from "@/lib/python";
import type { GraphPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Home() {
  let initial: GraphPayload | null = null;
  let initialError: string | null = null;
  try {
    initial = await runPythonJson<GraphPayload>(["graph", "--json"], 60_000);
  } catch (e) {
    initialError =
      e instanceof Error
        ? `${e.message} — is Python available? (the web UI calls the engine in ../src)`
        : "Graph engine failed";
  }
  return <BrainApp initial={initial} initialError={initialError} />;
}
