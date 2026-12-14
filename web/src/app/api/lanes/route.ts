// What trucks were booked at before on a route, so the desk can suggest a budget.
import { laneStats } from "@/lib/history.ts";
import { allLoads } from "@/lib/store.ts";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return Response.json(laneStats(allLoads(), q.get("from") ?? "", q.get("to") ?? ""));
}
