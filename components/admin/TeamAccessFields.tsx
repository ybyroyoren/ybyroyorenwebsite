"use client";

import { useState } from "react";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import styles from "@/app/admin/admin.module.css";

/** "Owner" (everything) or "staff" with a tick for each area they may work in. Posts `role` and `permissions`. */
export function TeamAccessFields({ defaultRole = "staff", defaultPermissions = [] }: { defaultRole?: "owner" | "staff"; defaultPermissions?: Permission[] }) {
  const [role, setRole] = useState<"owner" | "staff">(defaultRole);

  return (
    <>
      <div className={styles.field}>
        <label>סוג משתמש</label>
        <select name="role" value={role} onChange={(e) => setRole(e.target.value as "owner" | "staff")}>
          <option value="staff">צוות — לפי הרשאות</option>
          <option value="owner">בעלים — גישה מלאה</option>
        </select>
      </div>
      {role === "staff" && (
        <div className={styles.field}>
          <label>הרשאות</label>
          <div style={{ display: "grid", gap: 8 }}>
            {PERMISSIONS.map((p) => (
              <label key={p.key} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontWeight: 400 }}>
                <input type="checkbox" name="permissions" value={p.key} defaultChecked={defaultPermissions.includes(p.key)} style={{ marginTop: 4 }} />
                <span>
                  <b>{p.label}</b>
                  <br />
                  <span className={styles.muted}>{p.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
