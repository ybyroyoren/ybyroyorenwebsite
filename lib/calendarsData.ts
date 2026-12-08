import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { calendarFromRow, withFixedCalendars, type CalendarInfo } from "@/lib/calendars";

export async function loadCalendars(): Promise<CalendarInfo[]> {
  const { data } = await supabaseAdmin().from("calendars").select("*");
  return withFixedCalendars((data ?? []).map(calendarFromRow));
}
