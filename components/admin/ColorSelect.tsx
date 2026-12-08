"use client";

import { useState } from "react";
import { CALENDAR_COLORS } from "@/lib/calendars";

/** A colour list with a swatch that follows the choice. */
export function ColorSelect({ name, value, className, swatchClass }: { name: string; value: string; className: string; swatchClass: string }) {
  const [color, setColor] = useState(value);
  return (
    <span className={className}>
      <i className={swatchClass} style={{ background: color }} />
      <select name={name} value={color} onChange={(e) => setColor(e.target.value)} aria-label="צבע">
        {CALENDAR_COLORS.map((c) => (
          <option key={c.value} value={c.value}>
            {c.name}
          </option>
        ))}
      </select>
    </span>
  );
}
