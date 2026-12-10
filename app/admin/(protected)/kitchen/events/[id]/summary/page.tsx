import { notFound } from "next/navigation";
import Link from "next/link";
import { can, requireAdminSection } from "@/lib/admin-auth";
import { getCompletedItemKeys, getEventById, getGuestsList, getKitchenGraph } from "@/lib/kitchen/data";
import {
  aggregateIngredientsForMenu,
  buildBringItems,
  buildEquipmentList,
  buildPrepForest,
  buildShoppingList,
  eventCostBreakdown,
  type PrepTreeNode,
} from "@/lib/kitchen/algorithms";
import { buildSummaryText } from "@/lib/kitchen/summaryText";
import { toggleCompletedItem } from "@/lib/actions/admin/kitchen-checklist";
import { closeKitchenEvent, reopenKitchenEvent } from "@/lib/actions/admin/kitchen-events";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { CopySummaryButton } from "@/components/admin/kitchen/CopySummaryButton";
import { PrintButton } from "@/components/admin/kitchen/PrintButton";
import {
  DEAL_STATUS_LABEL,
  KITCHEN_FACILITIES,
  RESTRICTION_TAGS,
  STAFF_ROLES,
  categoryLabel,
  dossierTotal,
  serviceStyleLabel,
} from "@/lib/kitchen/eventDossier";
import { formatCurrency } from "@/lib/pricing";
import adminStyles from "../../../../../admin.module.css";
import styles from "./summary.module.css";

const BRING_KIND_LABEL = { dish: "מנה", prep: "הכנה", ingredient: "מרכיב גלם", note: "נוסף" } as const;

function CheckRow({
  eventId,
  itemKey,
  done,
  label,
  qualifier,
  amount,
}: {
  eventId: string;
  itemKey: string;
  done: boolean;
  label: string;
  qualifier?: string;
  amount?: string;
}) {
  return (
    <form action={toggleCompletedItem} className={`${styles.checkRow} ${done ? styles.done : ""}`}>
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="itemKey" value={itemKey} />
      <input type="hidden" name="done" value={done ? "1" : "0"} />
      <div className={styles.checkMain}>
        <button type="submit" aria-label={done ? "בטל סימון" : "סמן כבוצע"}>
          {done ? "✓" : ""}
        </button>
        <span>
          {label}
          {qualifier && <span className={styles.checkQualifier}> ({qualifier})</span>}
        </span>
      </div>
      {amount && <span className={styles.checkAmount}>{amount}</span>}
    </form>
  );
}

function PrepNode({ node, eventId, completed, depth }: { node: PrepTreeNode; eventId: string; completed: Set<string>; depth: number }) {
  if (node.isReference) {
    return (
      <div className={styles.prepNode} style={{ marginRight: depth * 20 }}>
        <p className={adminStyles.muted}>
          ↳ {node.recipe.name} — פורט למעלה ({node.totalAmount} {node.recipe.baseUnit})
        </p>
      </div>
    );
  }

  const blockKey = `recipe:${node.recipeId}`;
  return (
    <div className={styles.prepNode} style={{ marginRight: depth * 20 }}>
      <CheckRow
        eventId={eventId}
        itemKey={blockKey}
        done={completed.has(blockKey)}
        label={node.recipe.name}
        qualifier={`${node.totalAmount} ${node.recipe.baseUnit}`}
      />
      {node.recipe.prepSteps.length > 0 && (
        <div className={styles.prepSteps}>
          {node.recipe.prepSteps.map((step, i) => {
            const stepKey = `step:${node.recipeId}:${step.id}`;
            return (
              <CheckRow
                key={step.id}
                eventId={eventId}
                itemKey={stepKey}
                done={completed.has(stepKey)}
                label={`${i + 1}. ${step.text}`}
              />
            );
          })}
        </div>
      )}
      {node.children.map((child) => (
        <PrepNode key={child.recipeId} node={child} eventId={eventId} completed={completed} depth={depth + 1} />
      ))}
    </div>
  );
}

export default async function EventSummaryPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminSection("kitchen_ledger");
  const isOwner = can(admin, "calendar");

  const { id } = await params;
  const [event, graph, guests, completed] = await Promise.all([
    getEventById(id),
    getKitchenGraph(),
    getGuestsList(),
    getCompletedItemKeys(id),
  ]);
  if (!event) notFound();

  const { recipesById, ingredientsById, suppliersById, equipmentById } = graph;
  const guestsById = new Map(guests.map((g) => [g.id, g]));

  const netTotals = aggregateIngredientsForMenu(event.menu, recipesById);
  const shoppingGroups = buildShoppingList(netTotals, ingredientsById, suppliersById);
  const prepForest = buildPrepForest(event.menu, recipesById);
  const isOffsite = event.eventType === "offsite";
  const equipmentRows = isOffsite ? buildEquipmentList(event.menu, recipesById, equipmentById) : [];
  const bringItems = isOffsite ? buildBringItems(event.menu, recipesById, ingredientsById) : [];
  const liveCost = isOwner ? eventCostBreakdown(event.menu, recipesById, ingredientsById) : null;
  // A closed event shows the cost frozen when it was closed, not today's prices.
  const frozen = isOwner ? event.costSnapshot : null;
  const cost = frozen
    ? { total: frozen.total, lines: frozen.lines.map((l) => ({ recipeId: l.recipeId, servings: l.servings, cost: l.cost })) }
    : liveCost;

  const summaryText = buildSummaryText(event, guestsById, shoppingGroups, prepForest, equipmentRows, bringItems, cost);
  const assignedSeats = event.seats.filter((s) => s.guestId);

  return (
    <>
      <div className={styles.head}>
        <div>
          <h1>{event.name}</h1>
          <p className={styles.meta}>
            {event.date ?? "ללא תאריך"} · {isOffsite ? "אירוע חוץ" : "אצלנו"} · {event.location || "—"} ·{" "}
            {event.guestCount} סועדים
          </p>
        </div>
        <div className={styles.actions}>
          <CopySummaryButton text={summaryText} />
          <PrintButton />
          {isOwner && (
            <Link href={`/admin/kitchen/events/${id}`} className={adminStyles.btnSecondary}>
              תיק האירוע
            </Link>
          )}
        </div>
      </div>

      {(() => {
        const dos = event.dossier;
        const label = (list: { value: string; label: string }[], v: string) => list.find((x) => x.value === v)?.label ?? v;
        const rows: [string, string][] = [
          ["סטטוס", DEAL_STATUS_LABEL[dos.dealStatus]],
          ["שעות", [dos.gatherTime && `התכנסות ${dos.gatherTime}`, dos.startTime && `התחלה ${dos.startTime}`, dos.endTime && `סיום ${dos.endTime}`].filter(Boolean).join(" · ")],
          ["סוג", [categoryLabel(dos.category, dos.categoryOther), serviceStyleLabel(dos.serviceStyle)].filter(Boolean).join(" · ")],
          ["כמויות", [`${event.guestCount} סועדים`, dos.kidsCount > 0 && `${dos.kidsCount} מנות ילדים`, dos.portionsCount !== null && `${dos.portionsCount} מנות שונות`].filter(Boolean).join(" · ")],
          ["מקום", [dos.venueName, event.location, dos.venueAccess].filter(Boolean).join(" · ")],
          ["מטבח במקום", [...dos.kitchenHas.map((v) => label(KITCHEN_FACILITIES, v)), dos.kitchenNotes].filter(Boolean).join(" · ")],
          ["איש קשר", [dos.clientName, dos.clientPhone].filter(Boolean).join(" · ")],
          ["איש קשר במקום", [dos.siteContactName, dos.siteContactPhone].filter(Boolean).join(" · ")],
          ["הגבלות כלליות", [...dos.generalRestrictionTags.map((v) => label(RESTRICTION_TAGS, v)), dos.generalRestrictions].filter(Boolean).join(" · ")],
          ["הגבלות לפי סועד", dos.dinerRestrictions.map((r) => `${r.name}: ${r.restriction}`).join(" | ")],
          ["תפריט", [dos.menuBuilt && "נבנה", dos.menuSent && "נשלח ללקוח", dos.menuApproved && "אושר", dos.menuNotes].filter(Boolean).join(" · ")],
          ["צוות", [...dos.staff.map((m) => `${m.name} (${label(STAFF_ROLES, m.role)})`), (dos.needManagers || dos.needCooks || dos.needWaiters) && `נדרש: ${dos.needManagers} מנהלים, ${dos.needCooks} טבחים, ${dos.needWaiters} מלצרים`].filter(Boolean).join(" · ")],
          ["שתייה", [dos.drinksByUs && `אנחנו דואגים לשתייה${dos.drinksNotes ? ` (${dos.drinksNotes})` : ""}`, dos.alcohol && `אלכוהול${dos.alcoholNotes ? ` (${dos.alcoholNotes})` : ""}`, dos.ice && `קרח${dos.iceNotes ? ` (${dos.iceNotes})` : ""}`].filter(Boolean).join(" · ")],
          ["ציוד מיוחד", [dos.specialEquipment, dos.bringServingWare && `כלי הגשה${dos.servingWareNotes ? `: ${dos.servingWareNotes}` : ""}`, dos.rentalNeeded && `השכרה${dos.rentalNotes ? `: ${dos.rentalNotes}` : ""}`].filter(Boolean).join(" · ")],
        ];
        if (isOwner && (dos.pricePerDiner !== null || dos.priceExtras.length > 0)) {
          rows.push(["מחיר", `${formatCurrency(dossierTotal(dos, event.guestCount).total)}${dos.pricePerDiner !== null ? ` (${formatCurrency(dos.pricePerDiner)} לסועד)` : ""}`]);
        }
        const shown = rows.filter(([, v]) => v);
        const openTasks = dos.tasks.filter((t) => !t.done);
        return (
          <div className={styles.section}>
            <h2>תיק האירוע</h2>
            <dl className={adminStyles.details} style={{ gridTemplateColumns: "max-content 1fr" }}>
              {shown.map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {openTasks.length > 0 && (
              <p style={{ marginTop: 10 }}>
                <b>משימות פתוחות:</b> {openTasks.map((t) => t.text).join(" · ")}
              </p>
            )}
          </div>
        );
      })()}

      {event.notes && (
        <div className={styles.section}>
          <h2>הערות</h2>
          <p>{event.notes}</p>
        </div>
      )}

      {assignedSeats.length > 0 && (
        <div className={styles.section}>
          <h2>סועדים</h2>
          <table className={styles.guestTable}>
            <tbody>
              {assignedSeats.map((seat) => {
                const guest = seat.guestId ? guestsById.get(seat.guestId) : null;
                if (!guest) return null;
                return (
                  <tr key={seat.seatIndex}>
                    <td>{guest.name}</td>
                    <td>{guest.phone || "—"}</td>
                    <td style={{ color: guest.restrictions ? "var(--danger)" : undefined, fontWeight: guest.restrictions ? 600 : 400 }}>
                      {guest.restrictions || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className={styles.section}>
        <h2>רשימת קניות</h2>
        {shoppingGroups.map((g) => (
          <div key={g.supplierId ?? "none"} className={styles.supplierGroup}>
            <h3>{g.supplierName}</h3>
            {g.rows.map((r) => {
              const key = `shopping:${r.ingredientId}`;
              return (
                <CheckRow
                  key={r.ingredientId}
                  eventId={id}
                  itemKey={key}
                  done={completed.has(key)}
                  label={r.displayName}
                  amount={`${r.purchaseAmount.toFixed(1)} ${r.displayUnit}`}
                />
              );
            })}
          </div>
        ))}
        {shoppingGroups.length === 0 && <p className={adminStyles.muted}>אין פריטים בתפריט האירוע.</p>}
      </div>

      <div className={styles.section}>
        <h2>רשימת הכנות</h2>
        {prepForest.map((node) => (
          <PrepNode key={node.recipeId} node={node} eventId={id} completed={completed} depth={0} />
        ))}
        {prepForest.length === 0 && <p className={adminStyles.muted}>אין פריטים בתפריט האירוע.</p>}
      </div>

      {isOffsite && (
        <div className={styles.section}>
          <h2>ציוד לקחת לאירוע</h2>
          {equipmentRows.map((e) => {
            const key = `equipment:${e.equipId}`;
            return (
              <CheckRow
                key={e.equipId}
                eventId={id}
                itemKey={key}
                done={completed.has(key)}
                label={e.name}
                amount={`× ${e.qty}`}
              />
            );
          })}
          {equipmentRows.length === 0 && <p className={adminStyles.muted}>אין ציוד לקחת.</p>}
        </div>
      )}

      {isOffsite && (
        <div className={styles.section}>
          <h2>פריטים והכנות לקחת</h2>
          {bringItems.map((b) => {
            const key = `bring:${b.key}`;
            return (
              <CheckRow
                key={b.key}
                eventId={id}
                itemKey={key}
                done={completed.has(key)}
                label={b.label}
                qualifier={BRING_KIND_LABEL[b.kind]}
                amount={b.kind === "note" ? undefined : `${b.amount.toFixed(1)} ${b.unit}`}
              />
            );
          })}
          {bringItems.length === 0 && <p className={adminStyles.muted}>אין פריטים לקחת.</p>}
        </div>
      )}

      {isOwner && cost && (
        <div className={styles.section}>
          <h2>עלות חומרי גלם</h2>
          {frozen && (
            <p className={adminStyles.muted}>
              העלות ננעלה ב-{new Date(frozen.takenAt).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" })}, והעלות נשמרה כפי שהייתה אז.
              שינויי מחיר מאז לא משפיעים עליה. {frozen.partial ? "בזמן הסגירה לחלק מהמרכיבים עדיין לא היה מחיר, והסכום חלקי. " : ""}
              שינוי בתפריט האירוע לא יעדכן אותה: פתחו מחדש ונעלו שוב.
              {liveCost && Math.abs(liveCost.total - frozen.total) > 0.005 && ` (לפי המחירים של היום: ${formatCurrency(liveCost.total)})`}
            </p>
          )}
          {cost.lines.map((line) => {
            const recipe = recipesById.get(line.recipeId);
            return (
              <p key={line.recipeId}>
                {recipe?.name ?? "—"} ({line.servings} {recipe?.baseUnit}): {formatCurrency(line.cost)}
              </p>
            );
          })}
          <p style={{ fontWeight: 700, marginTop: 8 }}>סה&quot;כ: {formatCurrency(cost.total)}</p>
          <p>ממוצע לסועד: {formatCurrency(event.guestCount > 0 ? cost.total / event.guestCount : 0)}</p>
          <p className={styles.disclaimer}>
            עלות חומרי גלם בלבד — לא כולל עבודה, ציוד, הובלה או רווח.
          </p>
          <form action={frozen ? reopenKitchenEvent : closeKitchenEvent} style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={event.id} />
            {frozen ? (
              <ConfirmButton className={adminStyles.btnSecondary} message="לפתוח את האירוע מחדש? העלות השמורה תימחק והעלות תחושב שוב לפי המחירים הנוכחיים.">
                פתיחה מחדש (חישוב לפי מחירים נוכחיים)
              </ConfirmButton>
            ) : (
              <ConfirmButton
                className={adminStyles.btnSecondary}
                message="לנעול את עלות האירוע ולשמור את העלות הנוכחית? שינויי מחיר בהמשך לא ישנו את העלות של האירוע הזה."
              >
                נעילת העלות (שמירת העלות הנוכחית)
              </ConfirmButton>
            )}
          </form>
        </div>
      )}
    </>
  );
}
