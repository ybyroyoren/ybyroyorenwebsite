import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/admin-auth";
import { scheduleCalendarSync } from "@/lib/calendarSync";
import { createEvent, type EventInput } from "@/lib/kitchen/event-mutations";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const admin = await requirePermission("calendar");
  if (!admin) {
    return NextResponse.json({ error: "אין הרשאה" }, { status: 403 });
  }

  const { fromEntryId, ...input } = (await request.json()) as EventInput & { fromEntryId?: string };
  const result = await createEvent(input);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  // The event file takes the place of the calendar entry it was made from.
  if (fromEntryId) await supabaseAdmin().from("calendar_entries").delete().eq("id", fromEntryId);
  scheduleCalendarSync();
  return NextResponse.json({ id: result.id });
}
