import { PERMISSIONS, requireAdmin } from "@/lib/admin-auth";
import { ChangePasswordForm } from "@/components/admin/ChangePasswordForm";
import styles from "../../admin.module.css";

export default async function AdminAccountPage() {
  const admin = await requireAdmin();
  return (
    <>
      <h1>החשבון שלי</h1>
      <div className={styles.card}>
        <p>
          מחוברים כ-<b>{admin.email}</b> ({admin.role === "owner" ? "בעלים — גישה מלאה" : "צוות"}).
        </p>
        {admin.role !== "owner" && (
          <p>
            ההרשאות שלך:{" "}
            {PERMISSIONS.filter((p) => admin.permissions.includes(p.key)).map((p) => p.label).join(" · ") || "אין הרשאות עדיין"}
          </p>
        )}
        <p className={styles.muted}>החיבור נשמר בדפדפן הזה, ואין צורך להזין סיסמה בכל כניסה. ״התנתקות״ בתפריט מנתקת אותו.</p>
      </div>
      <div className={styles.card}>
        <h2>החלפת סיסמה</h2>
        <ChangePasswordForm email={admin.email} />
      </div>
    </>
  );
}
