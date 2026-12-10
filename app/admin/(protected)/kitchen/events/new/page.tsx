import { redirect } from "next/navigation";
import { can, requireAdminSection } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getGuestsList, getRecipes } from "@/lib/kitchen/data";
import { getActiveTeamNames } from "@/lib/team";
import { prefillFromInquiry } from "@/lib/kitchen/inquiryPrefill";
import { entryFromRow } from "@/lib/calendarEntries";
import { EventEditorForm, type EventPrefill } from "@/components/admin/kitchen/EventEditorForm";
import styles from "../../../../admin.module.css";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ date?: string; inquiry?: string; entry?: string }> }) {
  const admin = await requireAdminSection("kitchen_ledger");
  if (!can(admin, "calendar")) redirect("/admin/kitchen/events");

  const { date, inquiry, entry } = await searchParams;
  const [recipes, guests, staffNames] = await Promise.all([getRecipes(), getGuestsList(), getActiveTeamNames()]);
  const dishRecipes = recipes.filter((r) => r.type === "dish").map((r) => ({ id: r.id, name: r.name, baseUnit: r.baseUnit }));

  let prefill: EventPrefill = {};
  if (inquiry) {
    const { data } = await supabaseAdmin().from("event_inquiries").select("*").eq("id", inquiry).maybeSingle();
    if (data) prefill = prefillFromInquiry(data);
  }
  if (entry) {
    const { data } = await supabaseAdmin().from("calendar_entries").select("*").eq("id", entry).maybeSingle();
    if (data) {
      const e = entryFromRow(data);
      prefill = {
        name: e.title,
        date: e.startDate,
        location: e.location,
        notes: e.details,
        dossier: { dealStatus: "open", startTime: e.startTime, endTime: e.endTime },
        fromEntryId: e.id,
      };
    }
  }
  if (date && ISO_DATE.test(date)) prefill = { ...prefill, date };

  return (
    <>
      <h1>תיק אירוע חדש</h1>
      {prefill.fromEntryId && <p className={styles.muted}>אחרי השמירה, תיק האירוע יחליף את הרשומה בלוח.</p>}
      <EventEditorForm dishRecipes={dishRecipes} guests={guests} staffNames={staffNames} prefill={prefill} />
    </>
  );
}
