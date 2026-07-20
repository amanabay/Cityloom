"use client";

import Link from "next/link";
import {
  listArchivedSessions,
  type ArchivedSessionMeta,
} from "@/lib/results/sessionSnapshot";
import { useEffect, useState } from "react";

export default function SessionArchivePanel({
  compact = false,
}: {
  compact?: boolean;
}) {
  const [items, setItems] = useState<ArchivedSessionMeta[]>([]);

  useEffect(() => {
    setItems(listArchivedSessions());
  }, []);

  if (items.length === 0) {
    return (
      <p className="text-[11px] text-muted leading-relaxed">
        Finished plans are archived in this browser when a commission completes.
        Use <span className="text-foreground">New session</span> to plan again
        without losing history.
      </p>
    );
  }

  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <p className="font-display text-[10px] uppercase tracking-widest text-muted">
        Past plans · this browser
      </p>
      <ul className="space-y-1.5 max-h-48 overflow-y-auto">
        {items.map((e) => (
          <li key={e.sessionId}>
            <Link
              href={`/plan/${e.sessionId}`}
              className="block rounded-md border border-border bg-surface-2/40 px-2.5 py-1.5 hover:bg-surface-3 transition-colors"
            >
              <div className="font-display text-[11px] uppercase tracking-wide text-foreground truncate">
                {e.areaName || "Plan"}
              </div>
              <div className="text-[10px] text-muted truncate">
                {new Date(e.createdAt).toLocaleString()}
                {e.scoreAfter != null
                  ? ` · score ${Math.round(e.scoreAfter)}`
                  : ""}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
