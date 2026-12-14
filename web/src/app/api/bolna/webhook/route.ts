// Bolna agent webhook: call status updates and the final transcript.
import { settleAndNotify } from "@/lib/finish.ts";
import { closeUnreported, isDone } from "@/lib/loads.ts";
import { scheduleRetry, shouldRetry } from "@/lib/retry.ts";
import { findCallByExecution, intakeSession, latestForSession } from "@/lib/store.ts";
import type { Turn } from "@/lib/types.ts";

interface Execution {
  id?: string;
  execution_id?: string;
  status?: string;
  transcript?: string;
  telephony_data?: { recording_url?: string | null };
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Execution | null;
  const executionId = body?.execution_id ?? body?.id;
  const found = executionId ? findCallByExecution(executionId) : undefined;

  // The transporter's phone-in: keep its transcript on the load it posted.
  const session = executionId ? intakeSession(executionId) : undefined;
  if (!found && session && body?.transcript) {
    const load = latestForSession(session);
    if (load) load.intake = parseTranscript(body.transcript, Date.now());
    return Response.json({ ok: true });
  }

  if (!body || !found) return Response.json({ ok: true, ignored: true });

  const { load, call } = found;
  const now = Date.now();

  // Bolna's transcript replaces the lines the tools logged during the call.
  const recording = body.telephony_data?.recording_url;
  if (recording && /^https:\/\//.test(recording)) call.recordingUrl = recording;

  if (body.transcript) {
    call.transcript = parseTranscript(body.transcript, now);
    call.transcriptFinal = true;
  }

  if (!isDone(call)) {
    switch (body.status) {
      case "ringing":
      case "initiated":
        call.status = "ringing";
        break;
      case "in-progress":
        call.status = "talking";
        break;
      case "no-answer":
      case "busy":
        if (shouldRetry(load, call)) {
          scheduleRetry(load, call, now);
          break;
        }
        call.status = "no_answer";
        call.endedAt = now;
        break;
      case "failed":
      case "error":
      case "canceled":
        call.status = "failed";
        call.endedAt = now;
        break;
      case "completed":
      case "call-disconnected":
        // The call ended without an outcome being reported.
        closeUnreported(call, now);
        break;
    }
  }

  await settleAndNotify(load);
  return Response.json({ ok: true });
}

// Bolna transcripts look like "assistant: ...\nuser: ...".
function parseTranscript(raw: string, at: number): Turn[] {
  return raw
    .split("\n")
    .map((line) => line.match(/^\s*(assistant|agent|user)\s*:\s*(.+)$/i))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ who: /user/i.test(m[1]) ? "owner" : "agent", text: m[2].trim(), at }));
}
