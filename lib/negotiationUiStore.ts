"use client";

// Negotiation UI state — session-scoped map/feed/score state that used to
// live as ~20 useStates inside MapRenderer. Keyed by active sessionId so a
// new session can reset cleanly without touching drawing/area store.

import { create } from "zustand";
import type { Conflict, BenchmarkScore } from "@/lib/all_types";
import type { FeedItem } from "@/components/map/streamTypes";
import type {
  CompletionSummary,
  CostSummaryPayload,
  ProposalWithParcel,
} from "@/components/map/useNegotiationSession";
import type { Insight } from "@/lib/geo/insightsGenerator";
import type { AccordSignatureData } from "@/lib/benchmark/accordSignature";
import type { CouncilVoteRequest } from "@/components/map/CouncilVoteCard";
import type { LensId } from "@/components/map/LensSwitcher";

export type CommittedProposalRow = {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
};

/** Solo-agent baseline parcel outcomes (for Baseline vs Negotiated lens). */
export type BaselineProposalRow = {
  parcel_id: string;
  action: string;
  proposed_type?: string;
  proposed_height?: number;
  budget_impact?: number;
  rationale?: string;
};

export type ConflictProposalRow = {
  agent: string;
  parcel: import("@/lib/all_types").Parcel;
  rationale: string;
  grounding_warning?: boolean;
};

export type ConflictHover = {
  x: number;
  y: number;
  agent?: string;
  agentLabel?: string;
  rationale?: string;
  tension?: string;
  conflictType?: string;
  groundingWarning?: boolean;
  /** heatmap / territory extras */
  title?: string;
  intensity?: number;
  proposedType?: string;
  action?: string;
} | null;

export type CitizenCritiqueRow = {
  persona: string;
  sentiment: string;
  concerns: string[];
  suggestions: string[];
};

interface NegotiationUiStore {
  sessionId: string | null;
  feed: FeedItem[];
  isProcessing: boolean;
  pipelineProgress: string;
  reviseBriefOpen: boolean;
  reviseBriefText: string;

  liveConflicts: Conflict[];
  liveProposalsByConflict: Record<string, ConflictProposalRow[]>;
  allLiveProposals: ProposalWithParcel[];
  liveResolvedByConflict: Record<string, string>;
  resolvedMethods: Record<string, string>;
  committedProposals: CommittedProposalRow[];
  /**
   * Last negotiation fight snapshot — held for replay after conflicts clear
   * so judges can re-watch the exploded stacks.
   */
  lastConflictSnapshot: {
    conflicts: Conflict[];
    proposals: Record<string, ConflictProposalRow[]>;
    resolved: Record<string, string>;
    methods: Record<string, string>;
  } | null;
  /** When true, map shows lastConflictSnapshot instead of live. */
  replayingLastConflict: boolean;

  conflictHover: ConflictHover;
  serverContestedness: Map<string, number>;
  conflictHits: Map<string, number>;

  currentReport: string | null;
  currentScore: BenchmarkScore | null;
  baselineScore: BenchmarkScore | null;
  /** Parcel-level baseline plan — enables baseline_vs lens when non-empty. */
  baselineProposals: BaselineProposalRow[];
  originalScore: BenchmarkScore | null;
  costSummary: CostSummaryPayload | null;
  currentInsights: Insight[];
  accordData: AccordSignatureData | null;
  /** Negotiation rounds completed (revision cycles). */
  revisionCycles: number;
  /** From grounding_report SSE. */
  groundingClean: number;
  groundingWarned: number;
  /** Living-phase citizen personas (agent society). */
  citizenCritiques: CitizenCritiqueRow[];

  activePanelTab: string;
  showCompletion: boolean;
  completionSummary: CompletionSummary | null;
  activeLens: LensId;
  councilVote: CouncilVoteRequest | null;
  panelCollapsed: boolean;
  mobilePanelOpen: boolean;

  setSessionId: (id: string | null) => void;
  appendFeed: (item: FeedItem) => void;
  setFeed: (feed: FeedItem[] | ((prev: FeedItem[]) => FeedItem[])) => void;
  setIsProcessing: (v: boolean) => void;
  setPipelineProgress: (s: string) => void;
  setReviseBriefOpen: (v: boolean) => void;
  setReviseBriefText: (s: string) => void;

  setLiveConflicts: (c: Conflict[]) => void;
  setLiveProposalsByConflict: (p: Record<string, ConflictProposalRow[]>) => void;
  setAllLiveProposals: (p: ProposalWithParcel[]) => void;
  setLiveResolvedByConflict: (r: Record<string, string>) => void;
  setResolvedMethods: (m: Record<string, string>) => void;
  setCommittedProposals: (p: CommittedProposalRow[]) => void;
  setLastConflictSnapshot: (
    s: NegotiationUiStore["lastConflictSnapshot"]
  ) => void;
  setReplayingLastConflict: (v: boolean) => void;
  replayLastConflict: () => void;

  setConflictHover: (h: ConflictHover) => void;
  setServerContestedness: (m: Map<string, number>) => void;
  setConflictHits: (
    m: Map<string, number> | ((prev: Map<string, number>) => Map<string, number>)
  ) => void;
  recordConflictHits: (parcelIds: string[]) => void;
  resetHeatmap: () => void;

  setCurrentReport: (r: string | null) => void;
  setCurrentScore: (s: BenchmarkScore | null) => void;
  setBaselineScore: (s: BenchmarkScore | null) => void;
  setBaselineProposals: (p: BaselineProposalRow[]) => void;
  setOriginalScore: (s: BenchmarkScore | null) => void;
  setCostSummary: (c: CostSummaryPayload | null) => void;
  setCurrentInsights: (i: Insight[]) => void;
  setAccordData: (a: AccordSignatureData | null) => void;
  setRevisionCycles: (n: number) => void;
  setGroundingStats: (clean: number, warned: number) => void;
  setCitizenCritiques: (c: CitizenCritiqueRow[]) => void;

  setActivePanelTab: (t: string) => void;
  setShowCompletion: (v: boolean) => void;
  setCompletionSummary: (s: CompletionSummary | null) => void;
  setActiveLens: (l: LensId) => void;
  setCouncilVote: (v: CouncilVoteRequest | null) => void;
  setPanelCollapsed: (v: boolean) => void;
  setMobilePanelOpen: (v: boolean) => void;

  /** Reset negotiation fields when starting a new analysis session. */
  resetNegotiation: (opts?: { keepFeedWelcome?: boolean }) => void;
}

const welcomeItem = (): FeedItem => {
  const now = new Date().toISOString();
  return {
    id: `welcome-${now}`,
    type: "proposal",
    agent: "Cityloom",
    summary: "Welcome to Cityloom. Draw an area on the map to begin analysis.",
    timestamp: now,
    round: 0,
  };
};

export const useNegotiationUiStore = create<NegotiationUiStore>((set, get) => ({
  sessionId: null,
  feed: [],
  isProcessing: false,
  pipelineProgress: "Processing urban design brief…",
  reviseBriefOpen: false,
  reviseBriefText: "",

  liveConflicts: [],
  liveProposalsByConflict: {},
  allLiveProposals: [],
  liveResolvedByConflict: {},
  resolvedMethods: {},
  committedProposals: [],
  lastConflictSnapshot: null,
  replayingLastConflict: false,

  conflictHover: null,
  serverContestedness: new Map(),
  conflictHits: new Map(),

  currentReport: null,
  currentScore: null,
  baselineScore: null,
  baselineProposals: [],
  originalScore: null,
  costSummary: null,
  currentInsights: [],
  accordData: null,
  revisionCycles: 0,
  groundingClean: 0,
  groundingWarned: 0,
  citizenCritiques: [],

  activePanelTab: "feed",
  showCompletion: false,
  completionSummary: null,
  activeLens: "plan",
  councilVote: null,
  panelCollapsed: false,
  mobilePanelOpen: false,

  setSessionId: (id) => set({ sessionId: id }),
  appendFeed: (item) => set({ feed: [...get().feed, item] }),
  setFeed: (feed) =>
    set({
      feed: typeof feed === "function" ? feed(get().feed) : feed,
    }),
  setIsProcessing: (v) => set({ isProcessing: v }),
  setPipelineProgress: (s) => set({ pipelineProgress: s }),
  setReviseBriefOpen: (v) => set({ reviseBriefOpen: v }),
  setReviseBriefText: (s) => set({ reviseBriefText: s }),

  setLiveConflicts: (c) => set({ liveConflicts: c }),
  setLiveProposalsByConflict: (p) => set({ liveProposalsByConflict: p }),
  setAllLiveProposals: (p) => set({ allLiveProposals: p }),
  setLiveResolvedByConflict: (r) => set({ liveResolvedByConflict: r }),
  setResolvedMethods: (m) => set({ resolvedMethods: m }),
  setCommittedProposals: (p) => set({ committedProposals: p }),
  setLastConflictSnapshot: (s) => set({ lastConflictSnapshot: s }),
  setReplayingLastConflict: (v) => set({ replayingLastConflict: v }),
  replayLastConflict: () => {
    const snap = get().lastConflictSnapshot;
    if (!snap || snap.conflicts.length === 0) return;
    set({
      replayingLastConflict: true,
      liveConflicts: snap.conflicts,
      liveProposalsByConflict: snap.proposals,
      liveResolvedByConflict: {},
      resolvedMethods: snap.methods,
    });
    // After a beat, show resolution collapse, then clear
    window.setTimeout(() => {
      set({
        liveResolvedByConflict: snap.resolved,
      });
    }, 1800);
    window.setTimeout(() => {
      set({
        replayingLastConflict: false,
        liveConflicts: [],
        liveProposalsByConflict: {},
        liveResolvedByConflict: {},
      });
    }, 4500);
  },

  setConflictHover: (h) => set({ conflictHover: h }),
  setServerContestedness: (m) => set({ serverContestedness: m }),
  setConflictHits: (m) =>
    set({
      conflictHits: typeof m === "function" ? m(get().conflictHits) : m,
    }),
  recordConflictHits: (parcelIds) => {
    const next = new Map(get().conflictHits);
    for (const id of parcelIds) next.set(id, (next.get(id) ?? 0) + 1);
    set({ conflictHits: next });
  },
  resetHeatmap: () =>
    set({ conflictHits: new Map(), serverContestedness: new Map() }),

  setCurrentReport: (r) => set({ currentReport: r }),
  setCurrentScore: (s) => set({ currentScore: s }),
  setBaselineScore: (s) => set({ baselineScore: s }),
  setBaselineProposals: (p) => set({ baselineProposals: p }),
  setOriginalScore: (s) => set({ originalScore: s }),
  setCostSummary: (c) => set({ costSummary: c }),
  setCurrentInsights: (i) => set({ currentInsights: i }),
  setAccordData: (a) => set({ accordData: a }),
  setRevisionCycles: (n) => set({ revisionCycles: n }),
  setGroundingStats: (clean, warned) =>
    set({ groundingClean: clean, groundingWarned: warned }),
  setCitizenCritiques: (c) => set({ citizenCritiques: c }),

  setActivePanelTab: (t) => set({ activePanelTab: t }),
  setShowCompletion: (v) => set({ showCompletion: v }),
  setCompletionSummary: (s) => set({ completionSummary: s }),
  setActiveLens: (l) => set({ activeLens: l }),
  setCouncilVote: (v) => set({ councilVote: v }),
  setPanelCollapsed: (v) => set({ panelCollapsed: v }),
  setMobilePanelOpen: (v) => set({ mobilePanelOpen: v }),

  resetNegotiation: () => {
    set({
      sessionId: null,
      isProcessing: false,
      pipelineProgress: "Processing urban design brief…",
      reviseBriefOpen: false,
      reviseBriefText: "",
      liveConflicts: [],
      liveProposalsByConflict: {},
      allLiveProposals: [],
      liveResolvedByConflict: {},
      resolvedMethods: {},
      committedProposals: [],
      lastConflictSnapshot: null,
      replayingLastConflict: false,
      conflictHover: null,
      serverContestedness: new Map(),
      conflictHits: new Map(),
      currentReport: null,
      currentScore: null,
      baselineScore: null,
      baselineProposals: [],
      originalScore: null,
      costSummary: null,
      currentInsights: [],
      accordData: null,
      revisionCycles: 0,
      groundingClean: 0,
      groundingWarned: 0,
      citizenCritiques: [],
      showCompletion: false,
      completionSummary: null,
      activeLens: "plan",
      councilVote: null,
      activePanelTab: "feed",
    });
  },
}));

/** Seed welcome feed when empty (safe to call after resetNegotiation). */
export function seedWelcomeFeed(): void {
  const store = useNegotiationUiStore.getState();
  if (store.feed.length === 0) {
    store.appendFeed(welcomeItem());
  }
}
