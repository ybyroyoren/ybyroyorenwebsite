import { parsePermissions, requireAdminSection } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { revokeTeamMember, updateTeamMemberAccess } from "@/lib/actions/admin/team";
import { CreateTeamMemberForm } from "@/components/admin/CreateTeamMemberForm";
import { TeamAccessFields } from "@/components/admin/TeamAccessFields";
import styles from "../../admin.module.css";

export default async function AdminTeamPage() {
  const admin = await requireAdminSection("team");
  const db = supabaseAdmin();

  const { data: profiles } = await db
    .from("admin_profiles")
    .select("id, role, permissions, created_at")
    .order("created_at", { ascending: true });

  const {
    data: { users },
  } = await db.auth.admin.listUsers();
  const emailById = new Map(users.map((u) => [u.id, u.email ?? "—"]));

  return (
    <>
      <h1>צוות</h1>

      <div className={styles.card}>
        <h2>הוספת איש/אשת צוות</h2>
        <p className={styles.muted}>
          בעלים רואה ועושה הכל. לאיש צוות מסמנים בדיוק את התחומים שהוא עובד בהם. ההרשאות נשמרות לפי אדם, ואפשר לשנות אותן בכל רגע.
        </p>
        <CreateTeamMemberForm />
      </div>

      {(profiles ?? []).map((p) => {
        const isMe = p.id === admin.id;
        const owner = p.role === "owner";
        return (
          <div key={p.id} className={styles.card}>
            <h2>
              {emailById.get(p.id) ?? "—"}
              {isMe && <span className={styles.muted}> (אני)</span>}
            </h2>
            {isMe ? (
              <p>בעלים — גישה מלאה</p>
            ) : (
              <>
                <form action={updateTeamMemberAccess} className={styles.form}>
                  <input type="hidden" name="id" value={p.id} />
                  <TeamAccessFields defaultRole={owner ? "owner" : "staff"} defaultPermissions={parsePermissions(p.permissions)} />
                  <button type="submit" className={styles.btn}>
                    שמירת הרשאות
                  </button>
                </form>
                <form action={revokeTeamMember} style={{ marginTop: 12 }}>
                  <input type="hidden" name="id" value={p.id} />
                  <button type="submit" className={styles.btnDanger}>
                    הסרת גישה
                  </button>
                </form>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
