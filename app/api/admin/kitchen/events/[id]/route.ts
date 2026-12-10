import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/admin-auth";
import { scheduleCalendarSync } from "@/lib/calendarSync";
import { deleteEvent, updateEvent, type EventInput } from "@/lib/kitchen/event-mutations";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePermission("calendar");
  if (!admin) {
    return NextResponse.json({ error: "אין הרשאה" }, { status: 403 });
  }

  const { id } = await params;
  const input = (await request.json()) as EventInput;
  const result = await updateEvent(id, input);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  scheduleCalendarSync();
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePermission("calendar");
  if (!admin) {
    return NextResponse.json({ error: "אין הרשאה" }, { status: 403 });
  }

  const { id } = await params;
  await deleteEvent(id);
  scheduleCalendarSync();
  return NextResponse.json({ ok: true });
}
