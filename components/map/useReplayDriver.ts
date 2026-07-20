"use client";

// Replay driver — plays a saved event log through the same live-state
// setters that runNegotiation's onRound callback uses in MapRenderer.tsx.
//
// Important: never call sink setters (Zustand appendFeed / setLiveConflicts)
// from inside a React setState updater — that triggers
// "Cannot update a component while rendering a different component".
// Index is advanced via a ref; applyEvent runs outside the updater.

import { useState, useCallback, useRef, useEffect } from "react";
import type { Event as CityloomEvent, Conflict, Parcel } from "@/lib/all_types";
import type { FeedItem } from "./streamTypes";

interface ReplaySinks {
  setLiveConflicts: (c: Conflict[]) => void;
  setLiveProposalsByConflict: (
    p: Record<string, Array<{ agent: string; parcel: Parcel; rationale: string }>>
  ) => void;
  setLiveResolvedByConflict: (r: Record<string, string>) => void;
  appendFeed: (item: FeedItem) => void;
  parcelsById: Map<string, Parcel>;
}

export function useReplayDriver(sinks: ReplaySinks) {
  const [events, setEvents] = useState<CityloomEvent[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sinksRef = useRef(sinks);
  sinksRef.current = sinks;

  // Keep index/events in refs so play/step never need to call applyEvent
  // inside a setState functional updater.
  const currentIndexRef = useRef(-1);
  const eventsRef = useRef<CityloomEvent[]>([]);
  eventsRef.current = events;

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const applyEvent = useCallback((ev: CityloomEvent) => {
    const s = sinksRef.current;
    switch (ev.type) {
      case "negotiation_round": {
        const payload = ev.payload as {
          round: number;
          conflicts: Conflict[];
          proposals: Array<{
            agent: string;
            action: { parcel_id: string; rationale: string };
          }>;
          resolutions: Array<{ conflict_id: string; winner: string }>;
        };
        s.setLiveConflicts(payload.conflicts ?? []);
        const propsByConflict: Record<
          string,
          Array<{ agent: string; parcel: Parcel; rationale: string }>
        > = {};
        for (const c of payload.conflicts ?? []) {
          const parcel = s.parcelsById.get(c.parcel_id);
          if (!parcel) continue;
          propsByConflict[c.id] = (payload.proposals ?? [])
            .filter(
              (p) =>
                c.agents_involved.includes(p.agent) &&
                p.action.parcel_id === c.parcel_id
            )
            .map((p) => ({
              agent: p.agent,
              parcel,
              rationale: p.action.rationale,
            }));
        }
        s.setLiveProposalsByConflict(propsByConflict);
        const resolvedMap: Record<string, string> = {};
        for (const r of payload.resolutions ?? []) {
          resolvedMap[r.conflict_id] = r.winner;
        }
        s.setLiveResolvedByConflict(resolvedMap);

        s.appendFeed({
          id: `replay-round-${payload.round}-${ev.timestamp}`,
          type: "negotiation_round",
          agent: ev.agent,
          summary: `[Replay] Round ${payload.round}: ${(payload.conflicts ?? []).length} conflicts, ${(payload.resolutions ?? []).length} resolved.`,
          timestamp: ev.timestamp,
          round: payload.round,
        });
        break;
      }
      case "commit": {
        const payload = ev.payload as {
          parcel_id?: string;
          action?: string;
          assigned_to?: string;
          rationale?: string;
        };
        s.appendFeed({
          id: `replay-commit-${ev.timestamp}-${payload.parcel_id ?? ""}`,
          type: "commit",
          agent: ev.agent,
          summary: `[Replay] ${payload.assigned_to ?? ev.agent}: ${payload.action ?? "commit"} on ${payload.parcel_id ?? ""}`,
          timestamp: ev.timestamp,
          round: ev.round,
        });
        break;
      }
      case "mcp_call":
        break;
      default: {
        const knownFeedTypes = new Set([
          "proposal",
          "conflict_raised",
          "negotiation_round",
          "vote",
          "resolution",
          "commit",
          "citizen_critique",
          "human_vote",
        ]);
        const feedType = knownFeedTypes.has(ev.type)
          ? (ev.type as FeedItem["type"])
          : "proposal";
        s.appendFeed({
          id: `replay-${ev.type}-${ev.timestamp}-${ev.round}`,
          type: feedType,
          agent: ev.agent,
          summary: `[Replay] ${ev.type} — ${ev.agent}`,
          timestamp: ev.timestamp,
          round: ev.round,
        });
      }
    }
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const load = useCallback(
    (log: CityloomEvent[]) => {
      clearTimer();
      currentIndexRef.current = -1;
      eventsRef.current = log;
      setEvents(log);
      setCurrentIndex(-1);
      setIsPlaying(false);
      sinksRef.current.setLiveConflicts([]);
      sinksRef.current.setLiveProposalsByConflict({});
      sinksRef.current.setLiveResolvedByConflict({});
    },
    [clearTimer]
  );

  /** Advance one event; apply side effects outside React setState updaters. */
  const step = useCallback(() => {
    const log = eventsRef.current;
    const next = currentIndexRef.current + 1;
    if (next >= log.length) return;
    const ev = log[next];
    currentIndexRef.current = next;
    applyEvent(ev);
    setCurrentIndex(next);
  }, [applyEvent]);

  const play = useCallback(
    (intervalMs = 900) => {
      const log = eventsRef.current;
      if (log.length === 0) return;
      clearTimer();
      setIsPlaying(true);
      timerRef.current = setInterval(() => {
        const eventsNow = eventsRef.current;
        const next = currentIndexRef.current + 1;
        if (next >= eventsNow.length) {
          clearTimer();
          setIsPlaying(false);
          return;
        }
        const ev = eventsNow[next];
        currentIndexRef.current = next;
        applyEvent(ev);
        setCurrentIndex(next);
      }, intervalMs);
    },
    [applyEvent, clearTimer]
  );

  const pause = useCallback(() => {
    clearTimer();
    setIsPlaying(false);
  }, [clearTimer]);

  const reset = useCallback(() => {
    clearTimer();
    currentIndexRef.current = -1;
    setIsPlaying(false);
    setCurrentIndex(-1);
    sinksRef.current.setLiveConflicts([]);
    sinksRef.current.setLiveProposalsByConflict({});
    sinksRef.current.setLiveResolvedByConflict({});
  }, [clearTimer]);

  return {
    events,
    currentIndex,
    isPlaying,
    load,
    play,
    pause,
    step,
    reset,
    totalEvents: events.length,
  };
}
