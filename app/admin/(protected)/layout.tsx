import { accessibleSections, requireAdmin } from "@/lib/admin-auth";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { RefreshOnResume } from "@/components/admin/RefreshOnResume";
import styles from "../admin.module.css";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();

  return (
    <div className={styles.shell}>
      <RefreshOnResume />
      <AdminSidebar email={admin.email} roleLabel={admin.role === "owner" ? "בעלים" : "צוות"} allowed={accessibleSections(admin)} />
      <div className={styles.content}>{children}</div>
    </div>
  );
}
