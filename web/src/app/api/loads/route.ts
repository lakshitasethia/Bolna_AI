import { PASSCODE_HEADER, passcodeOk } from "@/lib/access.ts";
import { bolnaConfigured } from "@/lib/bolna.ts";
import { dispatch } from "@/lib/dispatch.ts";
import { createLoad, hasPhone } from "@/lib/loads.ts";
import { forBrowser } from "@/lib/exposure.ts";
import { dialProblem } from "@/lib/guard.ts";
import { latestForSession, loadForRequest, rememberRequest, saveLoad } from "@/lib/store.ts";
import type { LoadInput } from "@/lib/types.ts";

// The desk polls this after a phone-in, to find the load the transporter just posted.
export async function GET(req: Request) {
  const session = new URL(req.url).searchParams.get("session");
  const load = session ? latestForSession(session) : undefined;
  const full = passcodeOk(req.headers.get(PASSCODE_HEADER));
  return load ? Response.json(forBrowser(load, full)) : Response.json({ error: "No load yet." }, { status: 404 });
}

export async function POST(req: Request) {
  const input = (await req.json().catch(() => null)) as (LoadInput & { requestId?: string }) | null;
  const problem = validate(input);
  if (problem) return Response.json({ error: problem }, { status: 400 });

  // The same click, sent again after a slow answer: hand back the load it made.
  const repeat = loadForRequest(input!.requestId);
  if (repeat) return Response.json(repeat, { status: 200 });

  if (input!.mode === "live") {
    if (!passcodeOk(req.headers.get(PASSCODE_HEADER))) {
      return Response.json({ error: "Enter the desk passcode to make real calls.", passcode: true }, { status: 401 });
    }
    const busy = dialProblem(input!.contacts);
    if (busy) return Response.json({ error: busy }, { status: 409 });
  }

  const load = createLoad(input!);
  saveLoad(load);
  rememberRequest(input!.requestId, load.id);

  await dispatch(load);

  return Response.json(load, { status: 201 });
}

function validate(input: LoadInput | null): string | null {
  if (!input) return "Send the load as JSON.";
  if (!input.from?.trim() || !input.to?.trim()) return "Add both pickup and drop places.";
  if (!(input.target > 0) || !(input.ceiling > 0)) return "Set an opening rate and a maximum rate.";
  if (input.target > input.ceiling) return "The opening rate has to be at or below the maximum rate.";
  if (!input.contacts?.length) return "Add at least one truck owner to call.";
  if (input.mode === "live") {
    if (!bolnaConfigured()) return "Live calls need BOLNA_API_KEY and BOLNA_AGENT_ID on the server.";
    const bad = input.contacts.find((c) => c.phone.trim() && !hasPhone(c));
    if (bad) return `${bad.name || "An owner"} has a phone number that isn't valid: ${bad.phone}. Use 10 digits.`;
    if (!input.contacts.some(hasPhone)) return "Add a 10-digit phone number for at least one owner.";
    if (input.contacts.some((c) => !hasPhone(c) && !c.persona)) {
      return "Owners without a phone number are simulated, so they need a simulated persona.";
    }
  }
  return null;
}
