import { normalizeMobile } from "./vehicle.ts";
import { inr } from "./negotiate.ts";
import type { Load } from "./types.ts";

// "Okhla, Delhi" and "Delhi" are the same lane end: compare cities.
export const laneKey = (place: string) => (place.split(",").at(-1) ?? "").trim().toLowerCase();

export interface LaneStats {
  count: number;
  last: number;
  low: number;
  high: number;
}

// What trucks were booked at before on this route, to set the next budget by.
export function laneStats(loads: Load[], from: string, to: string): LaneStats | null {
  const a = laneKey(from);
  const b = laneKey(to);
  if (!a || !b) return null;
  const rates = loads
    .filter((l) => l.status === "booked" && l.booking && laneKey(l.from) === a && laneKey(l.to) === b)
    .sort((x, y) => x.createdAt - y.createdAt)
    .map((l) => l.booking!.rate);
  if (!rates.length) return null;
  return { count: rates.length, last: rates.at(-1)!, low: Math.min(...rates), high: Math.max(...rates) };
}

export interface RecentBooking {
  loadId: string;
  at: number;
  from: string;
  to: string;
  pickup: string;
  ownerName: string;
  ownerPhone: string;
  rate: number;
  vehicle: string;
  driverPhone: string;
  detailsToCheck: boolean;
}

// Real bookings, the ones whose numbers need a person first.
export function recentBookings(loads: Load[], limit = 20): RecentBooking[] {
  return loads
    .filter((l) => l.status === "booked" && l.booking && l.mode === "live")
    .map((l) => {
      const b = l.booking!;
      const call = l.calls.find((c) => c.id === b.callId);
      return {
        loadId: l.id,
        at: l.createdAt,
        from: l.from,
        to: l.to,
        pickup: l.pickup,
        ownerName: b.ownerName,
        ownerPhone: call?.contact.phone ?? "",
        rate: b.rate,
        vehicle: b.vehicle,
        driverPhone: b.driverPhone,
        detailsToCheck: b.detailsToCheck,
      };
    })
    .sort((x, y) => Number(y.detailsToCheck) - Number(x.detailsToCheck) || y.at - x.at)
    .slice(0, limit);
}

// The confirmation the agent promises at the end of the call, ready to send.
export function confirmationText(load: Load): string {
  const b = load.booking;
  if (!b) return "";
  return [
    `नमस्ते ${b.ownerName.split(" ")[0]} जी, ${load.transporter} की तरफ़ से गाड़ी पक्की।`,
    `${load.from} से ${load.to}, ${load.pickup}।`,
    `रेट ${inr(b.rate)}।`,
    b.vehicle ? `गाड़ी: ${b.vehicle}` : "",
    b.driverPhone ? `ड्राइवर: ${b.driverPhone}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// A WhatsApp link that opens a chat with the message typed in, or null for a bad number.
export function whatsAppLink(phone: string, text: string): string | null {
  const mobile = normalizeMobile(phone);
  return mobile ? `https://wa.me/91${mobile}?text=${encodeURIComponent(text)}` : null;
}
