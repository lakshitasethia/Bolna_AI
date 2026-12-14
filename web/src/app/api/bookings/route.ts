// Real bookings for the desk, flagged ones first. They carry owners' and
// drivers' numbers, so only the desk passcode opens them.
import { PASSCODE_HEADER, passcodeOk } from "@/lib/access.ts";
import { recentBookings } from "@/lib/history.ts";
import { allLoads } from "@/lib/store.ts";

export async function GET(req: Request) {
  if (!passcodeOk(req.headers.get(PASSCODE_HEADER))) {
    return Response.json({ error: "Enter the desk passcode." }, { status: 401 });
  }
  return Response.json(recentBookings(allLoads()));
}
