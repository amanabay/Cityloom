"use client";

import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import type { Polygon } from "geojson";
import DeckGL from "@deck.gl/react";
import { Map as MapLibreMap } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { WebMercatorViewport } from "@deck.gl/core";
import { useCityStore, type SelectedArea } from "@/lib/cityStore";
import {
  seedWelcomeFeed,
  useNegotiationUiStore,
} from "@/lib/negotiationUiStore";
import { useMapScene } from "@/components/map/useMapScene";
import {
  useVolumetricConflictLayers,
  buildForcedConflictFixture,
} from "@/components/map/VolumetricConflictLayer";
import { useConflictHeatmapLayer } from "@/components/map/ConflictHeatmapLayer";
import { useIngestedLayers } from "@/hooks/useIngestedLayers";
import { useProposalLayer } from "@/hooks/useProposalLayer";
import {
  INITIAL_VIEW_STATE,
  MAP_STYLE,
  CONFLICT_CAMERA_PITCH,
  CONFLICT_CAMERA_BEARING,
  AGENT_COLORS,
  BASEMAP_STYLE_URL,
} from "@/components/map/constants";
import SearchBar from "@/components/map/SearchBar";
import DrawingTool, { type ShapeInfo, type DrawingMode } from "@/components/map/DrawingTool";
import ToastStack, {
  rateLimitToast,
  errorToast,
} from "@/components/map/ToastStack";
import QuickPickAreas from "@/components/map/QuickPickAreas";
import ChatPanel from "@/components/map/ChatPanel";
import BenchmarkPanel from "@/components/map/BenchmarkPanel";
import DataInspector from "@/components/map/DataInspector";
import ReplayControls from "@/components/map/ReplayControls";
import { useReplayDriver } from "@/components/map/useReplayDriver";
import CertificateOfApproval from "@/components/map/CertificateOfApproval";
import OutcomesPanel from "@/components/map/OutcomesPanel";
import ImpactChipsHud from "@/components/map/ImpactChipsHud";
import MarkdownBody from "@/components/map/MarkdownBody";
import {
  buildPlanResultsSnapshot,
  savePlanResults,
  type PlanResultsSnapshot,
} from "@/lib/results/sessionSnapshot";
import { computeAccordSignature } from "@/lib/benchmark/accordSignature";
import {
  saveLiveSession,
  loadLiveSession,
  clearLiveSession,
  markExpectMapRestore,
  consumeExpectMapRestore,
  consumeCameraHint,
} from "@/lib/results/liveSessionPersist";
import {
  buildImpactSummary,
  buildScoreStory,
} from "@/lib/benchmark/impactSummary";
import { useRouter } from "next/navigation";
import { agentColor, formatTime } from "@/components/map/feedHelpers";
import { ingestPolygon } from "@/lib/ingestion";
import { setRateLimitCallback } from "@/lib/geo/osmFetcher";
import { useNegotiationSession } from "@/components/map/useNegotiationSession";
import { buildAdjacencyGraph } from "@/lib/geo/adjacency";
import { buildConflictIntensityMap } from "@/lib/geo/contestedness";
import {
  rectanglePolygonFromCenter,
  zoomForAreaSize,
  DEFAULT_AREA_SIZE_M,
} from "@/lib/geo/areaFromCenter";
import BriefHistory, { saveToHistory } from "@/components/map/BriefHistory";
import ParcelInspector from "@/components/map/ParcelInspector";
import TabbedPanel from "@/components/map/TabbedPanel";
import { PanelSkeleton } from "@/components/map/TabbedPanel";
import PipelineStepper from "@/components/map/PipelineStepper";
import {
  computePipelineStage,
  type PipelineStage,
  Z,
} from "@/components/map/constants";
import LensSwitcher, { type LensId } from "@/components/map/LensSwitcher";
import { useAgentTerritoryLayer } from "@/components/map/AgentTerritoryLayer";
import BeforeAfterSwipe from "@/components/map/BeforeAfterSwipe";
import BaselineVsNegotiatedSwipe from "@/components/map/BaselineVsNegotiatedSwipe";
import TransformedParcelsHud from "@/components/map/TransformedParcelsHud";
import AgentColorLegend from "@/components/map/AgentColorLegend";
import PromptBar from "@/components/map/PromptBar";
import CouncilVoteCard from "@/components/map/CouncilVoteCard";
import NegotiationProgressOverlay from "@/components/map/NegotiationProgressOverlay";
import IngestSummaryHud from "@/components/map/IngestSummaryHud";
import WelcomeLanding from "@/components/map/WelcomeLanding";
import HandPlaceModal from "@/components/map/HandPlaceModal";
import { applyHandPlace } from "@/lib/agent/handPlace";
import {
  buildPlanPdfMetrics,
  downloadPlanPdf,
  captureMapCanvas,
} from "@/lib/export/exportPlanPdf";
import type { ParcelType } from "@/lib/all_types";
import {
  createDrawingPreviewLayers,
  type DrawingEditState,
} from "@/components/map/drawingPreviewLayer";
import DrawingHud from "@/components/map/DrawingHud";
import { buildLiveProposalLayer } from "@/components/map/liveProposalLayer";
import { buildHandPlaceHighlightLayer } from "@/components/map/handPlaceHighlightLayer";
import { createAreaOverlayLayer } from "@/components/map/areaOverlayLayer";
import { ingestBuildingsFromArea } from "@/components/map/parcelIngestion";
import { cloneParcels } from "@/lib/all_types";
import SiteBriefHud from "@/components/map/SiteBriefHud";
import ConstraintGauges from "@/components/map/ConstraintGauges";
import CommissionTimeline from "@/components/map/CommissionTimeline";
import ConflictCardList from "@/components/map/ConflictCardList";
import EvidencePanel from "@/components/map/EvidencePanel";
import SessionArchivePanel from "@/components/map/SessionArchivePanel";
import { buildSiteBrief, type SiteBrief } from "@/lib/geo/siteBrief";
import { buildCommissionStory } from "@/lib/results/sessionSnapshot";
import { ensureGroundedReport } from "@/lib/benchmark/groundedReport";
import { projectedGreenPct } from "@/lib/agent/rules_engine";


export default function MapRenderer() {
  const router = useRouter();
  const session = useCityStore((s) => s.session);
  const error = useCityStore((s) => s.error);

  // Areas & drawing state
  const areas = useCityStore((s) => s.areas);
  const activeAreaId = useCityStore((s) => s.activeAreaId);
  const drawingPoints = useCityStore((s) => s.drawingPoints);
  const isDrawingMode = useCityStore((s) => s.isDrawingMode);
  const addDrawingPoint = useCityStore((s) => s.addDrawingPoint);
  const setDrawingPoints = useCityStore((s) => s.setDrawingPoints);
  const updateDrawingPoint = useCityStore((s) => s.updateDrawingPoint);
  const insertDrawingPoint = useCityStore((s) => s.insertDrawingPoint);
  const removeDrawingPoint = useCityStore((s) => s.removeDrawingPoint);
  const setIsDrawingMode = useCityStore((s) => s.setIsDrawingMode);
  const setAreaProgress = useCityStore((s) => s.setAreaProgress);
  const setAreaStatus = useCityStore((s) => s.setAreaStatus);
  const addArea = useCityStore((s) => s.addArea);

  const [viewState, setViewState] = useState(INITIAL_VIEW_STATE);
  const [dataQuality, setDataQuality] = useState<{ visible: boolean; count: number }>({
    visible: false,
    count: 0,
  });
  const [rateLimit, setRateLimit] = useState<{ visible: boolean; message?: string }>({
    visible: false,
  });
  // ── Toast stack state — dismiss also clears the source state so the
  //     toast doesn't reappear on the next render with a stale ID.
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const dismissToast = useCallback((id: string) => {
    setDismissedIds((prev) => new Set(prev).add(id));
    // Clear the source state for type-specific toasts
    if (id === "data-quality") {
      setDataQuality({ visible: false, count: 0 });
    } else if (id === "rate-limit") {
      setRateLimit({ visible: false });
    }
  }, []);
  const [drawingMode, setDrawingMode] = useState<DrawingMode>("polygon");
  const [promptText, setPromptText] = useState("");
  const [showBriefHistory, setShowBriefHistory] = useState(false);
  const [inspectedParcelId, setInspectedParcelId] = useState<string | null>(null);
  // Drawing edit state (stakes / mid-edge / drag)
  const [drawEdit, setDrawEdit] = useState<DrawingEditState>({
    dragIndex: null,
    hoverEdge: null,
    deleteFlashIndex: null,
    cursorLngLat: null,
  });
  const [drawCursorScreen, setDrawCursorScreen] = useState<{ x: number; y: number } | null>(null);
  const drawDragRef = useRef<number | null>(null);
  const closePolygonRef = useRef<(() => void) | null>(null);

  // ── Negotiation UI (Zustand — no longer 20+ useStates in this file) ──
  const feed = useNegotiationUiStore((s) => s.feed);
  const setFeed = useNegotiationUiStore((s) => s.setFeed);
  const appendFeed = useNegotiationUiStore((s) => s.appendFeed);
  const isProcessingPrompt = useNegotiationUiStore((s) => s.isProcessing);
  const setIsProcessingPrompt = useNegotiationUiStore((s) => s.setIsProcessing);
  const pipelineProgress = useNegotiationUiStore((s) => s.pipelineProgress);
  const setPipelineProgress = useNegotiationUiStore((s) => s.setPipelineProgress);
  const reviseBriefOpen = useNegotiationUiStore((s) => s.reviseBriefOpen);
  const setReviseBriefOpen = useNegotiationUiStore((s) => s.setReviseBriefOpen);
  const reviseBriefText = useNegotiationUiStore((s) => s.reviseBriefText);
  const setReviseBriefText = useNegotiationUiStore((s) => s.setReviseBriefText);
  const committedProposals = useNegotiationUiStore((s) => s.committedProposals);
  const lastConflictSnapshot = useNegotiationUiStore(
    (s) => s.lastConflictSnapshot
  );
  const replayLastConflict = useNegotiationUiStore(
    (s) => s.replayLastConflict
  );
  const setCommittedProposals = useNegotiationUiStore((s) => s.setCommittedProposals);
  const liveConflicts = useNegotiationUiStore((s) => s.liveConflicts);
  const setLiveConflicts = useNegotiationUiStore((s) => s.setLiveConflicts);
  const liveProposalsByConflict = useNegotiationUiStore((s) => s.liveProposalsByConflict);
  const setLiveProposalsByConflict = useNegotiationUiStore((s) => s.setLiveProposalsByConflict);
  const allLiveProposals = useNegotiationUiStore((s) => s.allLiveProposals);
  const setAllLiveProposals = useNegotiationUiStore((s) => s.setAllLiveProposals);
  const liveResolvedByConflict = useNegotiationUiStore((s) => s.liveResolvedByConflict);
  const setLiveResolvedByConflict = useNegotiationUiStore((s) => s.setLiveResolvedByConflict);
  const resolvedMethods = useNegotiationUiStore((s) => s.resolvedMethods);
  const setResolvedMethods = useNegotiationUiStore((s) => s.setResolvedMethods);
  const conflictHover = useNegotiationUiStore((s) => s.conflictHover);
  const setConflictHover = useNegotiationUiStore((s) => s.setConflictHover);
  const serverContestedness = useNegotiationUiStore((s) => s.serverContestedness);
  const setServerContestedness = useNegotiationUiStore((s) => s.setServerContestedness);
  const conflictHits = useNegotiationUiStore((s) => s.conflictHits);
  const currentReport = useNegotiationUiStore((s) => s.currentReport);
  const setCurrentReport = useNegotiationUiStore((s) => s.setCurrentReport);
  const currentScore = useNegotiationUiStore((s) => s.currentScore);
  const setCurrentScore = useNegotiationUiStore((s) => s.setCurrentScore);
  const baselineScore = useNegotiationUiStore((s) => s.baselineScore);
  const setBaselineScore = useNegotiationUiStore((s) => s.setBaselineScore);
  const baselineProposals = useNegotiationUiStore((s) => s.baselineProposals);
  const setBaselineProposals = useNegotiationUiStore((s) => s.setBaselineProposals);
  const revisionCycles = useNegotiationUiStore((s) => s.revisionCycles);
  const setRevisionCycles = useNegotiationUiStore((s) => s.setRevisionCycles);
  const groundingClean = useNegotiationUiStore((s) => s.groundingClean);
  const groundingWarned = useNegotiationUiStore((s) => s.groundingWarned);
  const setGroundingStats = useNegotiationUiStore((s) => s.setGroundingStats);
  const citizenCritiques = useNegotiationUiStore((s) => s.citizenCritiques);
  const originalScore = useNegotiationUiStore((s) => s.originalScore);
  const setOriginalScore = useNegotiationUiStore((s) => s.setOriginalScore);
  const costSummary = useNegotiationUiStore((s) => s.costSummary);
  const setCostSummary = useNegotiationUiStore((s) => s.setCostSummary);
  const currentInsights = useNegotiationUiStore((s) => s.currentInsights);
  const setCurrentInsights = useNegotiationUiStore((s) => s.setCurrentInsights);
  const accordData = useNegotiationUiStore((s) => s.accordData);
  const setAccordData = useNegotiationUiStore((s) => s.setAccordData);
  const sessionId = useNegotiationUiStore((s) => s.sessionId);
  const setSessionId = useNegotiationUiStore((s) => s.setSessionId);
  const activePanelTab = useNegotiationUiStore((s) => s.activePanelTab);
  const setActivePanelTab = useNegotiationUiStore((s) => s.setActivePanelTab);
  const showCompletion = useNegotiationUiStore((s) => s.showCompletion);
  const setShowCompletion = useNegotiationUiStore((s) => s.setShowCompletion);
  const completionSummary = useNegotiationUiStore((s) => s.completionSummary);
  const setCompletionSummary = useNegotiationUiStore((s) => s.setCompletionSummary);
  const activeLens = useNegotiationUiStore((s) => s.activeLens);
  const setActiveLens = useNegotiationUiStore((s) => s.setActiveLens);
  const councilVote = useNegotiationUiStore((s) => s.councilVote);
  const setCouncilVote = useNegotiationUiStore((s) => s.setCouncilVote);
  const panelCollapsed = useNegotiationUiStore((s) => s.panelCollapsed);
  const setPanelCollapsed = useNegotiationUiStore((s) => s.setPanelCollapsed);
  const mobilePanelOpen = useNegotiationUiStore((s) => s.mobilePanelOpen);
  const setMobilePanelOpen = useNegotiationUiStore((s) => s.setMobilePanelOpen);
  const recordConflictHits = useNegotiationUiStore((s) => s.recordConflictHits);
  const resetHeatmap = useNegotiationUiStore((s) => s.resetHeatmap);
  const resetNegotiation = useNegotiationUiStore((s) => s.resetNegotiation);

  const hasTiltedForConflicts = useRef(false);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  // Welcome / PDF / hand-place (UX polish track)
  const [handPlaceMode, setHandPlaceMode] = useState(false);
  const [handPlaceParcelId, setHandPlaceParcelId] = useState<string | null>(null);
  const [handPlaceError, setHandPlaceError] = useState<string | null>(null);
  const [handPlaceBusy, setHandPlaceBusy] = useState(false);
  const [handPlacePulse, setHandPlacePulse] = useState(0);
  useEffect(() => {
    if (!handPlaceMode) return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      setHandPlacePulse(((now - start) % 1600) / 1600);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [handPlaceMode]);
  const [pdfBusy, setPdfBusy] = useState(false);
  /** Reveal search/draw chrome while still on welcome (Search CTA). */
  const [welcomeChromeOpen, setWelcomeChromeOpen] = useState(false);
  const [lensBarCollapsed, setLensBarCollapsed] = useState(false);
  const [siteBrief, setSiteBrief] = useState<SiteBrief | null>(null);
  const [siteBriefDismissed, setSiteBriefDismissed] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [ingestSummaryDismissed, setIngestSummaryDismissed] = useState(false);

  // Welcome feed once
  useEffect(() => {
    seedWelcomeFeed();
  }, []);

  // Wire Overpass 429 → local toast state
  useEffect(() => {
    setRateLimitCallback((active) => {
      setRateLimit(
        active
          ? {
              visible: true,
              message:
                "OpenStreetMap is rate-limiting us — retrying another mirror…",
            }
          : { visible: false }
      );
    });
    return () => setRateLimitCallback(null);
  }, []);

  // Restore live commission ONLY when returning from plan story page
  // (flag set by markExpectMapRestore). Fresh load / new session = clean slate.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    if (!consumeExpectMapRestore()) {
      // Clean slate on normal launch — do not auto-open last Diff/plan
      return;
    }
    const live = loadLiveSession();
    const cameraHint = consumeCameraHint();
    // Plan page may only leave a camera hint (archive deep-link / no live persist)
    if (!live) {
      if (cameraHint) {
        setViewState((prev) => ({
          ...prev,
          longitude: cameraHint.longitude,
          latitude: cameraHint.latitude,
          zoom: cameraHint.zoom ?? Math.max(prev.zoom, 14.5),
          transitionDuration: 0,
        }));
      }
      return;
    }
    // Don't clobber an in-flight session
    if (useCityStore.getState().session?.status === "negotiating") return;

    useCityStore.setState({
      session: {
        id: live.sessionId,
        brief: live.brief,
        state: live.cityState,
        status:
          live.sessionStatus === "committed"
            ? "committed"
            : live.sessionStatus,
        created_at: live.savedAt,
      },
      // Keep active area id if it still exists in store (same SPA session)
      ...(live.areaId
        ? { activeAreaId: live.areaId }
        : {}),
    });
    setSessionId(live.sessionId);
    setCommittedProposals(live.committedProposals);
    setCurrentReport(live.currentReport);
    setCurrentScore(live.currentScore);
    setBaselineScore(live.baselineScore);
    setOriginalScore(live.originalScore);
    setCostSummary(live.costSummary);
    setGroundingStats(live.groundingClean, live.groundingWarned);
    setRevisionCycles(live.revisionCycles);
    setIsProcessingPrompt(false);
    setPipelineProgress("Restored last commission");
    // Prefer plan lens; only restore Diff if user had explicitly selected it
    if (live.activeLens && live.activeLens !== "beforeafter") {
      setActiveLens(live.activeLens as LensId);
    } else {
      setActiveLens("plan");
    }
    setActivePanelTab("outcomes");

    // Restore camera — do not leave user at default city
    const applyCamera = (
      longitude: number,
      latitude: number,
      zoom?: number,
      pitch?: number,
      bearing?: number
    ) => {
      setViewState((prev) => ({
        ...prev,
        longitude,
        latitude,
        zoom: zoom ?? prev.zoom,
        pitch: pitch ?? prev.pitch,
        bearing: bearing ?? prev.bearing,
        transitionDuration: 0,
      }));
    };

    if (
      live.viewState &&
      Number.isFinite(live.viewState.longitude) &&
      Number.isFinite(live.viewState.latitude)
    ) {
      applyCamera(
        live.viewState.longitude,
        live.viewState.latitude,
        live.viewState.zoom,
        live.viewState.pitch,
        live.viewState.bearing
      );
    } else if (cameraHint) {
      applyCamera(
        cameraHint.longitude,
        cameraHint.latitude,
        cameraHint.zoom ?? 15.2
      );
    } else if (live.areaBbox) {
      const [minLng, minLat, maxLng, maxLat] = live.areaBbox;
      applyCamera(
        (minLng + maxLng) / 2,
        (minLat + maxLat) / 2,
        Math.min(16.5, Math.max(13.5, 15))
      );
    } else if (live.cityState.parcels?.length) {
      // Fit to restored parcel centroids
      let minLng = Infinity,
        minLat = Infinity,
        maxLng = -Infinity,
        maxLat = -Infinity;
      for (const p of live.cityState.parcels) {
        const [lng, lat] = p.centroid ?? [0, 0];
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
      if (Number.isFinite(minLng) && maxLng > minLng) {
        applyCamera(
          (minLng + maxLng) / 2,
          (minLat + maxLat) / 2,
          Math.min(16.5, Math.max(13.5, 15))
        );
      }
    }
  }, [
    setSessionId,
    setCommittedProposals,
    setCurrentReport,
    setCurrentScore,
    setBaselineScore,
    setOriginalScore,
    setCostSummary,
    setGroundingStats,
    setRevisionCycles,
    setIsProcessingPrompt,
    setPipelineProgress,
    setActiveLens,
    setActivePanelTab,
  ]);

  // Map layers from state
  const state = session?.state ?? null;
  const { layers: baseLayers } = useMapScene(state);

  // Drawing preview — survey stakes + fill (Cityloom redesign)
  const drawPreviewLayers = useMemo(
    () =>
      isDrawingMode
        ? createDrawingPreviewLayers(drawingPoints, drawingMode, drawEdit)
        : [],
    [isDrawingMode, drawingPoints, drawingMode, drawEdit]
  );

  // Area overlay — always a fresh Layer instance (do not useMemo Layer objects;
  // conditional lens inclusion finalizes then re-adds them and crashes deck.gl).
  const areaOverlay = createAreaOverlayLayer(areas, activeAreaId);

  // Ingested OSM context layers — skip buildings once session parcels exist
  // (avoids double extrusion of the same footprints).
  const hasSessionParcels = (session?.state?.parcels?.length ?? 0) > 0;
  const ingestedLayers = useIngestedLayers(activeAreaId, {
    skipBuildings: hasSessionParcels,
  });

  // Force-test volumetric blend without waiting for a real negotiation.
  // Toggle via results/replay UI, or ?forceVolumetric=1 on first load.
  const [forceVolumetric, setForceVolumetric] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("forceVolumetric") === "1") {
      setForceVolumetric(true);
    }
  }, []);

  const forcedVolumetric = useMemo(() => {
    if (!forceVolumetric) return null;
    const parcels = state?.parcels ?? [];
    if (parcels.length === 0) return null;
    // Pick 2–3 spread-out parcels so concurrent exploded stacks are visible
    const sorted = [...parcels].sort(
      (a, b) => (b.height ?? 0) - (a.height ?? 0)
    );
    const pick: typeof parcels = [];
    for (const p of sorted) {
      if (pick.length >= 3) break;
      const far = pick.every((q) => {
        const dx = (p.centroid?.[0] ?? 0) - (q.centroid?.[0] ?? 0);
        const dy = (p.centroid?.[1] ?? 0) - (q.centroid?.[1] ?? 0);
        return Math.hypot(dx, dy) > 0.00015;
      });
      if (pick.length === 0 || far) pick.push(p);
    }
    if (pick.length === 0) pick.push(sorted[0]);
    return buildForcedConflictFixture(pick);
  }, [forceVolumetric, state?.parcels]);

  const volumetricConflicts = forcedVolumetric?.conflicts ?? liveConflicts;
  const volumetricProposals =
    forcedVolumetric?.proposals ?? liveProposalsByConflict;
  const volumetricResolved =
    forcedVolumetric?.resolved ?? liveResolvedByConflict;

  // Volumetric conflict blend layers — additive multi-agent fills + shockwave.
  const volumetricLayers = useVolumetricConflictLayers(
    volumetricConflicts,
    volumetricProposals,
    volumetricResolved,
    forcedVolumetric ? {} : resolvedMethods
  );

  // Replay driver — plays a saved event log through the same live-state
  // setters used by the live negotiation path. Demo safety net.
  const parcelsById = useMemo(() => {
    const map = new Map<string, import("@/lib/all_types").Parcel>();
    for (const p of session?.state.parcels ?? []) map.set(p.id, p);
    return map;
  }, [session?.state.parcels]);
  const replay = useReplayDriver({
    setLiveConflicts,
    setLiveProposalsByConflict,
    setLiveResolvedByConflict,
    appendFeed,
    parcelsById,
  });
  const [showReplay, setShowReplay] = useState(false);

  // Live proposal overlay — fresh Layer instances every render (deck.gl id-match)
  const liveProposalLayers =
    allLiveProposals.length === 0
      ? []
      : buildLiveProposalLayer(allLiveProposals);

  // Committed proposal overlay — shows the final plan on the map
  const proposalOverlayLayers = useProposalLayer(state, committedProposals);

  // ── Conflict heatmap intensity ───────────────────────────────────────
  // Distinct agents proposing on the same parcel (contention signal).
  const proposalAgentCounts = useMemo(() => {
    const agentsByParcel = new Map<string, Set<string>>();
    for (const p of allLiveProposals) {
      const set = agentsByParcel.get(p.parcel.id) ?? new Set<string>();
      set.add(p.agent);
      agentsByParcel.set(p.parcel.id, set);
    }
    const counts = new Map<string, number>();
    for (const [id, agents] of agentsByParcel) counts.set(id, agents.size);
    return counts;
  }, [allLiveProposals]);

  const intensityByParcel = useMemo(() => {
    const parcels = state?.parcels ?? [];
    const adjacency = state?.adjacency ?? {};
    if (parcels.length > 0 && Object.keys(adjacency).length > 0) {
      return buildConflictIntensityMap(
        parcels,
        adjacency,
        conflictHits,
        proposalAgentCounts
      );
    }
    // Before local state is ready, use the server-emitted contestedness map
    return serverContestedness;
  }, [state?.parcels, state?.adjacency, conflictHits, proposalAgentCounts, serverContestedness]);

  // When session is committed, dim ingested layers so the proposal layer is visible
  const isCommitted = session?.status === "committed";

  // ── Lens 2: Agent Territory layer ──
  const agentTerritoryLayers = useAgentTerritoryLayer(
    state?.parcels,
    committedProposals
  );

  // Heatmap — only visible when the "heatmap" lens is active.
  // The old `showHeatmap` toggle is superseded by the lens switcher.
  const heatmapLayers = useConflictHeatmapLayer(
    state?.parcels,
    intensityByParcel,
    conflictHits,
    activeLens === "heatmap"
  );

  const handPlaceLayer = buildHandPlaceHighlightLayer(
    state?.parcels,
    handPlaceMode && isCommitted,
    handPlacePulse
  );

  // Diff / Compare mount their own DeckGL stacks. Leaving the main DeckGL
  // mounted with an empty layer list still holds a WebGL context — on hosted
  // browsers that hits context limits and blanks the map when switching back.
  const overlayLens =
    activeLens === "beforeafter" || activeLens === "baseline_vs";
  const useMainDeck = !overlayLens;

  // Bump epoch only when *returning* from an overlay lens so the main deck
  // gets a clean WebGL context without remounting on every plan↔heatmap switch.
  const wasOverlayRef = useRef(false);
  const [deckEpoch, setDeckEpoch] = useState(0);
  useEffect(() => {
    if (wasOverlayRef.current && !overlayLens) {
      setDeckEpoch((n) => n + 1);
    }
    wasOverlayRef.current = overlayLens;
  }, [overlayLens]);

  // Build layer list every render with fresh Layer instances from factories above.
  // Do not memoize the Layer array — deck.gl diffs by id and transfers state.
  const allLayers = (() => {
    if (!useMainDeck) return [] as any[];
    const layers: any[] = [];

    if (activeLens === "plan" || activeLens === "heatmap") {
      // Always keep a footprint substrate after commit so the map never goes
      // empty if the proposal overlay is still building (hosted race).
      layers.push(...ingestedLayers);
      layers.push(...drawPreviewLayers);
      if (areaOverlay) layers.push(areaOverlay);
      layers.push(...baseLayers);
      layers.push(...heatmapLayers);
      layers.push(...liveProposalLayers);
      layers.push(...proposalOverlayLayers);
      layers.push(...volumetricLayers);
      if (handPlaceLayer) layers.push(handPlaceLayer);
    } else if (activeLens === "territory") {
      layers.push(...ingestedLayers);
      layers.push(...drawPreviewLayers);
      layers.push(...baseLayers);
      layers.push(...agentTerritoryLayers);
      if (handPlaceLayer) layers.push(handPlaceLayer);
    }
    return layers.filter(Boolean);
  })();

  const onViewStateChange = useCallback(
    ({ viewState: vs }: { viewState: Record<string, unknown> }) => {
      setViewState((prev) => ({ ...prev, ...vs }));
    },
    []
  );

  const unproject = useCallback(
    (x: number, y: number): [number, number] | null => {
      if (!mapContainerRef.current) return null;
      const rect = mapContainerRef.current.getBoundingClientRect();
      const viewport = new WebMercatorViewport({
        width: rect.width,
        height: rect.height,
        longitude: viewState.longitude,
        latitude: viewState.latitude,
        zoom: viewState.zoom,
        pitch: viewState.pitch,
        bearing: viewState.bearing,
      });
      const [lng, lat] = viewport.unproject([x - rect.left, y - rect.top]);
      return [lng, lat];
    },
    [viewState]
  );

  // ── DeckGL click handler ──
  // (completePolygonDrawing defined after handleShapeComplete below)
  const handleMapClick = useCallback(
    (info: {
      x: number;
      y: number;
      object?: Record<string, unknown> | null;
      layer?: { id?: string } | null;
      coordinate?: number[] | null;
      rightButton?: boolean;
      srcEvent?: MouseEvent;
    }) => {
      // Drawing mode interactions
      if (isDrawingMode) {
        const src = info.srcEvent;
        const isRight =
          info.rightButton ||
          (src && "button" in src && (src as MouseEvent).button === 2);

        // Right-click stake → redline delete
        if (
          isRight &&
          info.layer?.id === "drawing-stakes" &&
          info.object &&
          typeof info.object.index === "number"
        ) {
          const idx = info.object.index as number;
          setDrawEdit((e) => ({ ...e, deleteFlashIndex: idx }));
          setTimeout(() => {
            removeDrawingPoint(idx);
            setDrawEdit((e) => ({ ...e, deleteFlashIndex: null }));
          }, 180);
          return;
        }

        // Click mid-edge ghost → insert stake
        if (
          info.layer?.id === "drawing-mid-ghost" &&
          info.object &&
          typeof info.object.edgeIndex === "number"
        ) {
          const edge = info.object.edgeIndex as number;
          const pos = info.object.position as [number, number];
          insertDrawingPoint(edge + 1, pos);
          setDrawEdit((e) => ({ ...e, hoverEdge: null }));
          return;
        }

        // Click first stake when ≥3 points → close boundary (polygon)
        if (
          drawingMode === "polygon" &&
          drawingPoints.length >= 3 &&
          info.layer?.id === "drawing-stakes" &&
          info.object &&
          info.object.index === 0
        ) {
          closePolygonRef.current?.();
          return;
        }

        // Click existing stake → start drag (handled onDragStart); don't add
        if (info.layer?.id === "drawing-stakes") return;

        // Empty map click → place new stake
        const ll =
          info.coordinate && info.coordinate.length >= 2
            ? ([info.coordinate[0], info.coordinate[1]] as [number, number])
            : unproject(info.x, info.y);
        if (ll) addDrawingPoint(ll);
        return;
      }

      // deck.gl may pass Feature {properties} or flat props depending on layer
      const raw = info.object as Record<string, unknown> | null | undefined;
      const props = (raw?.properties ?? raw) as
        | {
            id?: string;
            parcel_id?: string;
            kind?: string;
            agent?: string;
            rationale?: string;
            tension_narration?: string;
            conflict_type?: string;
            grounding_warning?: boolean;
          }
        | undefined;

      if (props?.kind === "conflict_proposal" || props?.kind === "conflict_base") {
        setConflictHover({
          x: info.x,
          y: info.y,
          agent: props.agent,
          rationale: props.rationale,
          tension: props.tension_narration,
          conflictType: props.conflict_type,
          groundingWarning: props.grounding_warning,
        });
      }

      const parcelId =
        (typeof props?.id === "string" && props.id) ||
        (typeof props?.parcel_id === "string" && props.parcel_id) ||
        null;
      if (parcelId) {
        // Stretch A: hand-place / council override after commit — any parcel
        if (handPlaceMode && isCommitted) {
          const p = parcelsById.get(parcelId);
          if (p) {
            setHandPlaceParcelId(parcelId);
            setHandPlaceError(null);
            return;
          }
          setHandPlaceError("Could not resolve that parcel.");
          return;
        }
        setInspectedParcelId((prev) => (prev === parcelId ? null : parcelId));
      } else {
        setInspectedParcelId(null);
        setConflictHover(null);
      }
    },
    [
      isDrawingMode,
      drawingMode,
      drawingPoints.length,
      addDrawingPoint,
      insertDrawingPoint,
      removeDrawingPoint,
      unproject,
      handPlaceMode,
      isCommitted,
      parcelsById,
    ]
  );

  const handleMapHover = useCallback(
    (info: {
      x: number;
      y: number;
      object?: Record<string, unknown> | null;
      layer?: { id?: string } | null;
      coordinate?: number[] | null;
    }) => {
      if (isDrawingMode) {
        setDrawCursorScreen({ x: info.x, y: info.y });
        const ll =
          info.coordinate && info.coordinate.length >= 2
            ? ([info.coordinate[0], info.coordinate[1]] as [number, number])
            : null;
        // Detect nearest edge for mid-point ghost (polygon, 2+ points)
        let hoverEdge: number | null = null;
        if (
          drawingMode === "polygon" &&
          drawingPoints.length >= 2 &&
          ll &&
          drawDragRef.current === null
        ) {
          let bestD = Infinity;
          let bestI = -1;
          const n = drawingPoints.length;
          const edges = drawingPoints.length >= 3 ? n : n - 1;
          for (let i = 0; i < edges; i++) {
            const a = drawingPoints[i];
            const b = drawingPoints[(i + 1) % n];
            if (!a || !b) continue;
            // distance point-to-segment (approx in degrees)
            const dx = b[0] - a[0];
            const dy = b[1] - a[1];
            const len2 = dx * dx + dy * dy || 1e-12;
            let t = ((ll[0] - a[0]) * dx + (ll[1] - a[1]) * dy) / len2;
            t = Math.max(0, Math.min(1, t));
            const px = a[0] + t * dx;
            const py = a[1] + t * dy;
            const d = (ll[0] - px) ** 2 + (ll[1] - py) ** 2;
            // ~ pixel-ish threshold at zoom ~15
            if (d < bestD) {
              bestD = d;
              bestI = i;
            }
          }
          if (bestI >= 0 && bestD < 4e-8) hoverEdge = bestI;
        }
        setDrawEdit((e) => ({
          ...e,
          cursorLngLat: ll,
          hoverEdge: drawDragRef.current !== null ? null : hoverEdge,
        }));
        return;
      }

      // deck.gl may pass Feature {properties} or flat props
      const raw = info.object as Record<string, unknown> | null | undefined;
      const props = (raw?.properties ?? raw) as
        | {
            kind?: string;
            agent?: string;
            agent_label?: string;
            rationale?: string;
            tension_narration?: string;
            conflict_type?: string;
            grounding_warning?: boolean;
            intensity?: number;
            label?: string;
            proposed_type?: string;
            action?: string;
            id?: string;
          }
        | undefined;

      if (
        props &&
        (props.kind === "conflict_proposal" || props.kind === "conflict_base")
      ) {
        setConflictHover({
          x: info.x,
          y: info.y,
          agent: props.agent,
          rationale: props.rationale,
          tension: props.tension_narration,
          conflictType: props.conflict_type,
          groundingWarning: props.grounding_warning,
        });
      } else if (props?.kind === "agent_territory") {
        setConflictHover({
          x: info.x,
          y: info.y,
          agent: props.agent,
          agentLabel: props.agent_label,
          title: props.agent_label
            ? `Winning agent: ${props.agent_label}`
            : props.agent
              ? `Winning agent: ${props.agent}`
              : "Winning agent",
          rationale: props.rationale,
          action: props.action,
          proposedType: props.proposed_type,
        });
      } else if (props?.kind === "heatmap_hotspot") {
        setConflictHover({
          x: info.x,
          y: info.y,
          title: props.label ?? "Contestedness hotspot",
          intensity:
            typeof props.intensity === "number" ? props.intensity : undefined,
          conflictType:
            typeof props.intensity === "number"
              ? `Intensity ${(props.intensity * 100).toFixed(0)}%`
              : undefined,
        });
      } else {
        setConflictHover(null);
      }
    },
    [isDrawingMode, drawingMode, drawingPoints]
  );

  // ── Drawing callbacks ──
  const handleStartDraw = useCallback((mode: DrawingMode) => {
    setDrawingMode(mode);
    setDrawingPoints([]);
    setIsDrawingMode(true);
    setDrawEdit({
      dragIndex: null,
      hoverEdge: null,
      deleteFlashIndex: null,
      cursorLngLat: null,
    });
  }, [setDrawingPoints, setIsDrawingMode]);

  const handleUndoPoint = useCallback(() => {
    if (drawingPoints.length === 0) return;
    removeDrawingPoint(drawingPoints.length - 1);
  }, [drawingPoints.length, removeDrawingPoint]);

  const handleCancelDraw = useCallback(() => {
    setDrawingPoints([]);
    setIsDrawingMode(false);
    setDrawEdit({
      dragIndex: null,
      hoverEdge: null,
      deleteFlashIndex: null,
      cursorLngLat: null,
    });
  }, [setDrawingPoints, setIsDrawingMode]);

  // ── Shape Complete → Trigger Ingestion ──
  const handleShapeComplete = useCallback(
    async (shape: ShapeInfo) => {
      const now = new Date().toISOString();
      setFeed((prev) => [
        ...prev,
        {
          id: `ingest-start-${now}`,
          type: "proposal",
          agent: "Cityloom",
          summary: `Starting data ingestion for ${shape.shapeType} area...`,
          timestamp: now,
          round: 0,
        },
      ]);

      const areaId = await ingestPolygon(shape.polygon);

      if (areaId) {
        const area = useCityStore.getState().areas.find((a) => a.id === areaId);
        const totalFeatures = area
          ? Array.from(area.layerData.values()).reduce((sum, ld) => sum + (ld.features?.features?.length ?? 0), 0)
          : 0;
        setDataQuality({ visible: true, count: totalFeatures });
        // Fit camera to ingested area so layers are visible immediately
        if (area?.bbox) {
          const [minLng, minLat, maxLng, maxLat] = area.bbox;
          setViewState((vs) => ({
            ...vs,
            longitude: (minLng + maxLng) / 2,
            latitude: (minLat + maxLat) / 2,
            zoom: Math.min(16.5, Math.max(13.5, vs.zoom ?? 15)),
            pitch: 35,
            transitionDuration: 600,
          }));
        }
        setFeed((prev) => [
          ...prev,
          {
            id: `ingest-done-${areaId}`,
            type: "proposal",
            agent: "Cityloom",
            summary: `Data ingestion complete — ${totalFeatures} features loaded. Map layers are on.`,
            timestamp: new Date().toISOString(),
            round: 0,
          },
        ]);
        // Light site brief only here — full scorePlan runs on server at session start
        if (area && area.status === "ready") {
          try {
            setSiteBrief(
              buildSiteBrief(area.layerData, area.polygon, area.name)
            );
            setSiteBriefDismissed(false);
          } catch {
            /* ignore */
          }
        }
      } else {
        setFeed((prev) => [
          ...prev,
          {
            id: `ingest-fail-${Date.now()}`,
            type: "proposal",
            agent: "Cityloom",
            summary: "Data ingestion failed. Check the console for details.",
            timestamp: new Date().toISOString(),
            round: 0,
          },
        ]);
      }
      setIsDrawingMode(false);
      setDrawingPoints([]);
    },
    [setIsDrawingMode, setDrawingPoints]
  );

  // Close polygon boundary (first stake / Enter)
  const completePolygonDrawing = useCallback(() => {
    if (drawingMode !== "polygon" || drawingPoints.length < 3) return;
    handleShapeComplete({
      polygon: {
        type: "Polygon",
        coordinates: [[...drawingPoints, drawingPoints[0]]],
      },
      shapeType: "polygon",
    });
    setDrawEdit({
      dragIndex: null,
      hoverEdge: null,
      deleteFlashIndex: null,
      cursorLngLat: null,
    });
  }, [drawingMode, drawingPoints, handleShapeComplete]);

  closePolygonRef.current = completePolygonDrawing;

  // ── Location / Quick Pick / Coordinates ──
  const handleLocationSelect = useCallback(
    (lat: number, lng: number, zoom = 15) => {
      setViewState((prev) => ({ ...prev, latitude: lat, longitude: lng, zoom }));
    },
    []
  );

  /** Fly to lat/lng and create a rectangular study area (same path as draw). */
  const handleAreaAtLocation = useCallback(
    (lat: number, lng: number, sizeMeters = DEFAULT_AREA_SIZE_M) => {
      const zoom = zoomForAreaSize(sizeMeters);
      setViewState((prev) => ({
        ...prev,
        latitude: lat,
        longitude: lng,
        zoom,
      }));
      const polygon = rectanglePolygonFromCenter(lat, lng, sizeMeters);
      handleShapeComplete({ polygon, shapeType: "rectangle" });
    },
    [handleShapeComplete]
  );

  const handleQuickPick = useCallback(
    (area: { id: string; lat: number; lng: number; zoom: number }) => {
      // Compact ~400 m box — dense OSM cores get too heavy at 700 m+
      handleAreaAtLocation(area.lat, area.lng, DEFAULT_AREA_SIZE_M);
    },
    [handleAreaAtLocation]
  );

  // ── Auto-tilt camera when conflicts appear ─────────────────────────
  // Tilt helps read additive color blends and shockwave rings on parcels.
  const tiltRafRef = useRef<number | null>(null);
  useEffect(() => {
    if (liveConflicts.length > 0 && !hasTiltedForConflicts.current) {
      hasTiltedForConflicts.current = true;
      const startPitch = viewState.pitch;
      const startBearing = viewState.bearing;
      const startTime = performance.now();
      const duration = 1500;

      const animateCamera = () => {
        const elapsed = performance.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const ease = 1 - Math.pow(1 - progress, 3);

        setViewState((prev) => ({
          ...prev,
          pitch: startPitch + (CONFLICT_CAMERA_PITCH - startPitch) * ease,
          bearing: startBearing + (CONFLICT_CAMERA_BEARING - startBearing) * ease,
        }));

        if (progress < 1) {
          tiltRafRef.current = requestAnimationFrame(animateCamera);
        }
      };

      tiltRafRef.current = requestAnimationFrame(animateCamera);
    }

    if (liveConflicts.length === 0) {
      hasTiltedForConflicts.current = false;
    }

    return () => {
      if (tiltRafRef.current) {
        cancelAnimationFrame(tiltRafRef.current);
        tiltRafRef.current = null;
      }
    };
  }, [liveConflicts.length]);

  // Active area reference for prompt input (must be before hook calls)
  const activeArea = areas.find((a) => a.id === activeAreaId);

  // When a new area becomes ready, show ingest summary + open Data tab
  useEffect(() => {
    if (activeArea?.status === "ready" && activeAreaId) {
      setIngestSummaryDismissed(false);
      setActivePanelTab("data");
    }
  }, [activeArea?.status, activeAreaId, setActivePanelTab]);

  // Persist commission + camera so leaving to /plan/[id] and returning keeps place
  useEffect(() => {
    if (!sessionId || !session?.state) return;
    if (session.status !== "committed" && !currentScore) return;
    const bbox = activeArea?.bbox as
      | [number, number, number, number]
      | undefined;
    saveLiveSession({
      version: 1,
      savedAt: new Date().toISOString(),
      sessionId,
      brief: session.brief ?? "",
      areaId: activeAreaId,
      areaName: activeArea?.name,
      cityState: session.state,
      sessionStatus: session.status,
      committedProposals,
      currentReport,
      currentScore,
      baselineScore,
      originalScore,
      costSummary,
      groundingClean,
      groundingWarned,
      revisionCycles,
      activeLens,
      viewState: {
        longitude: Number(viewState.longitude),
        latitude: Number(viewState.latitude),
        zoom: Number(viewState.zoom),
        pitch: Number(viewState.pitch ?? 0),
        bearing: Number(viewState.bearing ?? 0),
      },
      areaBbox: bbox,
    });
  }, [
    sessionId,
    session?.state,
    session?.status,
    session?.brief,
    activeAreaId,
    activeArea?.name,
    activeArea?.bbox,
    committedProposals,
    currentReport,
    currentScore,
    baselineScore,
    originalScore,
    costSummary,
    groundingClean,
    groundingWarned,
    revisionCycles,
    activeLens,
    viewState.longitude,
    viewState.latitude,
    viewState.zoom,
    viewState.pitch,
    viewState.bearing,
  ]);

  // Light site brief when area becomes ready (no adjacency/scorePlan — those block UI)
  const siteBriefKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeArea || activeArea.status !== "ready") return;
    if (sessionId) return;
    const key = `${activeArea.id}:${activeArea.layerData.size}`;
    if (siteBriefKeyRef.current === key) return;
    siteBriefKeyRef.current = key;
    // Defer off the ingest paint frame so layers appear first
    const t = window.setTimeout(() => {
      try {
        setSiteBrief(
          buildSiteBrief(
            activeArea.layerData,
            activeArea.polygon,
            activeArea.name
          )
        );
        setSiteBriefDismissed(false);
      } catch {
        /* ignore */
      }
    }, 0);
    return () => clearTimeout(t);
  }, [activeArea?.id, activeArea?.status, activeArea?.layerData?.size, sessionId]);

  // Live green % for constraint gauges (grounded geometry)
  const liveGreenPct = useMemo(() => {
    if (!state?.parcels?.length) return siteBrief?.greenRatio ?? 0;
    try {
      return projectedGreenPct(state.parcels, []);
    } catch {
      return siteBrief?.greenRatio ?? 0;
    }
  }, [state?.parcels, siteBrief?.greenRatio]);

  // Live commission story from session event log + feed-shaped rounds
  const liveCommissionStory = useMemo(() => {
    const log = state?.event_log ?? [];
    if (log.length > 0) {
      return buildCommissionStory(
        log.map((e) => ({
          type: e.type,
          agent: e.agent,
          payload: e.payload,
          round: e.round,
        }))
      );
    }
    return buildCommissionStory(
      feed.map((f) => ({
        type: f.type,
        agent: f.agent,
        summary: f.summary,
        round: f.round,
      }))
    );
  }, [state?.event_log, feed]);

  // Recent MCP tools cited in feed
  const recentMcpTools = useMemo(() => {
    const tools: string[] = [];
    for (const item of feed) {
      for (const c of item.cited_mcp_calls ?? []) {
        if (c.tool) tools.push(c.tool);
      }
    }
    return tools;
  }, [feed]);

  // Report with grounded prefix for display
  const displayReport = useMemo(() => {
    if (!currentReport && !currentScore) return null;
    return ensureGroundedReport(currentReport, {
      areaName: activeArea?.name,
      brief: session?.brief,
      original: originalScore,
      baseline: baselineScore,
      multiagent: currentScore,
      groundingClean,
      groundingWarned,
      conflicts: state?.conflicts,
      revisionCycles,
    });
  }, [
    currentReport,
    currentScore,
    activeArea?.name,
    session?.brief,
    originalScore,
    baselineScore,
    groundingClean,
    groundingWarned,
    state?.conflicts,
    revisionCycles,
  ]);

  // ── Re-archive plan story when scores/report/accord arrive after complete ──
  // Hosted runs sometimes fire `complete` before score/accord settle; local
  // is often fast enough that a single save works.
  useEffect(() => {
    if (session?.status !== "committed") {
      return;
    }
    const sid = sessionId ?? session?.id;
    const st = session?.state;
    if (!sid || !st || !currentScore) return;
    const ui = useNegotiationUiStore.getState();
    const snap = buildPlanResultsSnapshot({
      sessionId: sid,
      areaName: activeArea?.name,
      brief: session?.brief,
      originalScore: originalScore,
      baselineScore: baselineScore,
      multiagentScore: currentScore,
      costSummary: costSummary,
      report: currentReport,
      groundingClean,
      groundingWarned,
      revisionCycles,
      committed: committedProposals,
      originalParcels:
        st.original_parcels?.length > 0 ? st.original_parcels : st.parcels,
      accordData: accordData,
      citizenSupport:
        completionSummary?.citizenSupport ??
        citizenCritiques.filter((c) => c.sentiment === "support").length,
      citizenTotal:
        completionSummary?.citizenTotal ?? citizenCritiques.length,
      eventLog: st.event_log,
    });
    savePlanResults(snap);
  }, [
    session?.status,
    session?.id,
    session?.brief,
    session?.state,
    sessionId,
    currentScore,
    originalScore,
    baselineScore,
    currentReport,
    costSummary,
    accordData,
    committedProposals,
    groundingClean,
    groundingWarned,
    revisionCycles,
    activeArea?.name,
    completionSummary,
    citizenCritiques,
  ]);

  // ── SSE negotiation session ─────────────────────────────────────────────
  const sseParcelsById = useMemo(() => {
    if (!activeArea) return new Map<string, import("@/lib/all_types").Parcel>();
    const parcels = ingestBuildingsFromArea(activeArea);
    return new Map(parcels.map((p) => [p.id, p]));
  }, [activeArea]);

  // ── Recompute AccordSignature whenever scores or session state update ──
  // Static import — dynamic chunks have failed silently on some production hosts.
  useEffect(() => {
    if (!currentScore) {
      setAccordData(null);
      return;
    }
    const finalState = useCityStore.getState().session?.state;
    if (!finalState?.parcels?.length) return;
    try {
      const groundingEvents = finalState.event_log.filter(
        (e) => e.type === "proposal"
      );
      const warned = groundingEvents.filter((e) => e.grounding_warning).length;
      const clean = groundingEvents.length - warned;
      const sig = computeAccordSignature({
        originalScore: originalScore ?? currentScore,
        baselineScore: baselineScore ?? currentScore,
        multiagentScore: currentScore,
        finalState,
        groundingStats: { clean, warned, total: groundingEvents.length },
      });
      setAccordData(sig);
    } catch (err) {
      console.warn("[accord] compute failed", err);
    }
  }, [
    currentScore,
    baselineScore,
    originalScore,
    session?.state?.parcels?.length,
    session?.status,
    setAccordData,
  ]);

  useNegotiationSession(
    sessionId,
    {
      appendFeed,
      setLiveConflicts,
      setLiveProposalsByConflict,
      setLiveResolvedByConflict,
      setResolvedMethods,
      setAllProposals: setAllLiveProposals,
      setCommittedProposals,
      setLastConflictSnapshot: (s) =>
        useNegotiationUiStore.getState().setLastConflictSnapshot(s),
      setCurrentReport,
      setCurrentScore: (score) => setCurrentScore(score ?? null),
      setBaselineScore: (score) => setBaselineScore(score ?? null),
      setBaselineProposals,
      setOriginalScore: (score) => setOriginalScore(score ?? null),
      setCostSummary: (summary) => setCostSummary(summary),
      setCurrentInsights: (insights) => setCurrentInsights(insights),
      setRevisionCycles,
      setGroundingStats,
      setCitizenCritiques: (c) =>
        useNegotiationUiStore.getState().setCitizenCritiques(c),
      setSessionStatus: (status) => {
        const cur = useCityStore.getState().session;
        if (cur) {
          useCityStore.setState({
            session: {
              ...cur,
              status:
                status === "committed" || status === "completed"
                  ? "committed"
                  : status === "error"
                    ? "error"
                    : cur.status,
            },
          });
        }
      },
      applyCommittedProposals: (proposals) => {
        const cur = useCityStore.getState().session;
        if (!cur?.state) return;
        const byId = new Map(proposals.map((p) => [p.parcel_id, p]));
        const originals =
          cur.state.original_parcels?.length > 0
            ? cur.state.original_parcels
            : cloneParcels(cur.state.parcels);
        const origById = new Map(originals.map((p) => [p.id, p]));
        const nextParcels = cur.state.parcels.map((parcel) => {
          const prop = byId.get(parcel.id);
          if (!prop) return parcel;
          return {
            ...parcel,
            type: (prop.proposed_type as typeof parcel.type) ?? parcel.type,
            height:
              prop.proposed_height != null
                ? prop.proposed_height
                : parcel.height,
            owner: prop.agent,
            locked: true,
          };
        });
        // Recompute changed against frozen OSM so overlay is never all-muted
        const enriched = proposals.map((p) => {
          const o = origById.get(p.parcel_id);
          const typeChanged = !!(
            p.proposed_type &&
            o &&
            p.proposed_type !== o.type
          );
          const heightChanged = !!(
            p.proposed_height != null &&
            o &&
            Math.abs(p.proposed_height - (o.height ?? 0)) > 0.5
          );
          return {
            ...p,
            changed: typeChanged || heightChanged || p.changed !== false,
          };
        });
        useNegotiationUiStore.getState().setCommittedProposals(enriched);
        useCityStore.getState().setState({
          ...cur.state,
          parcels: nextParcels,
          original_parcels: originals,
          event_log: [
            ...cur.state.event_log,
            {
              type: "commit" as const,
              agent: "coordinator",
              payload: {
                proposals: enriched.map((p) => ({
                  parcel_id: p.parcel_id,
                  agent: p.agent,
                  proposed_type: p.proposed_type,
                  proposed_height: p.proposed_height,
                  changed: p.changed,
                })),
              },
              round: cur.state.round,
              timestamp: new Date().toISOString(),
            },
          ],
        });
      },
      setIsProcessing: setIsProcessingPrompt,
      onComplete: (summary) => {
        setCompletionSummary(summary);
        setCouncilVote(null);
        // Persist results for /plan/[sessionId] even if score arrives late
        // (hosted SSE ordering can lag behind local).
        const sid = useNegotiationUiStore.getState().sessionId;
        const st = useCityStore.getState().session?.state;
        const ui = useNegotiationUiStore.getState();
        if (sid && st) {
          const score =
            ui.currentScore ??
            ({
              total_score: 0,
              violations: 0,
              green_pct: 0,
              budget_used: 0,
              diversity_index: 0,
              coverage_score: 0,
              street_connectivity: 0,
              building_density: 0,
            } as const);
          const snap = buildPlanResultsSnapshot({
            sessionId: sid,
            areaName: activeArea?.name,
            brief: useCityStore.getState().session?.brief,
            originalScore: ui.originalScore,
            baselineScore: ui.baselineScore,
            multiagentScore: score,
            costSummary: ui.costSummary,
            report: ui.currentReport,
            groundingClean: ui.groundingClean,
            groundingWarned: ui.groundingWarned,
            revisionCycles: ui.revisionCycles,
            committed: ui.committedProposals,
            originalParcels:
              st.original_parcels?.length > 0
                ? st.original_parcels
                : st.parcels,
            accordData: ui.accordData,
            citizenSupport: summary.citizenSupport,
            citizenTotal: summary.citizenTotal,
            eventLog: st.event_log,
          });
          savePlanResults(snap);
          setActivePanelTab("outcomes");
        } else {
          console.warn(
            "[plan-results] skip save on complete — missing session",
            { sid: !!sid, state: !!st }
          );
        }
        // Stay on Master Plan after commit — Difference Map only when user
        // picks it in the lens switcher (no auto slider).
        setActiveLens("plan");
        setTimeout(() => setShowCompletion(true), 500);
      },
      setCouncilVote,
      setPipelineProgress,
      parcelsById: sseParcelsById,
      setContestednessMap: (entries) => {
        setServerContestedness(
          new Map(entries.map((e) => [e.parcel_id, e.intensity]))
        );
      },
      recordConflictHits,
      resetHeatmap,
    }
  );

  // ── Prompt submission via SSE API path ─────────────────────────────────
  const handleSubmitPrompt = useCallback(async () => {
    const brief = promptText.trim();
    if (!brief) return;
    if (!activeArea || activeArea.status !== "ready") return;

    saveToHistory(brief);
    setShowBriefHistory(false);
    resetNegotiation();
    setIsProcessingPrompt(true);
    setPipelineProgress("Submitting brief…");
    const ts = new Date().toISOString();

    appendFeed({
      id: `prompt-${ts}`,
      type: "proposal",
      agent: "You",
      summary: brief,
      timestamp: ts,
      round: 0,
    });

    try {
      // Build parcels from ingested data — uses the same shared
      // ingestBuildingsFromArea() helper as sseParcelsById so IDs
      // are guaranteed identical.
      const parcels = ingestBuildingsFromArea(activeArea);

      if (parcels.length === 0) {
        appendFeed({
          id: `no-parcels-${Date.now()}`,
          type: "proposal",
          agent: "Cityloom",
          summary:
            "No buildings found in this area. Try drawing over a different area with visible buildings.",
          timestamp: new Date().toISOString(),
          round: 0,
        });
        setIsProcessingPrompt(false);
        return;
      }

      const adjacency = buildAdjacencyGraph(
        parcels.map((p) => ({ id: p.id, geometry: p.geometry }))
      );

      // Create session via API
      const res = await fetch("/api/cityloom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief, parcels, adjacency }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(err.error || `API returned ${res.status}`);
      }

      const { sessionId: newSessionId } = await res.json();
      setSessionId(newSessionId);
      setPromptText("");

      // Create local Zustand session for state tracking.
      // Freeze original_parcels as an independent deep clone so Diff lens /
      // GeoJSON export / labels never depend on working parcels staying
      // unmutated through commit.
      useCityStore.getState().createSession(brief);
      useCityStore.getState().setState({
        parcels: cloneParcels(parcels),
        original_parcels: cloneParcels(parcels),
        adjacency,
        constraints: {
          budget_cap: 1_000_000_000,
          budget_spent: 0,
          green_space_min_pct: 15,
          max_height: 100,
          target_density: "medium",
        },
        event_log: [],
        round: 0,
        conflicts: [],
        resolutions: [],
      });
      // Keep processing true until SSE ends — do not clear here
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to start session";
      appendFeed({
        id: `sse-error-${Date.now()}`,
        type: "proposal",
        agent: "Cityloom",
        summary: `Error starting negotiation: ${msg}`,
        timestamp: new Date().toISOString(),
        round: 0,
      });
      setIsProcessingPrompt(false);
    }
  }, [
    promptText,
    activeArea,
    appendFeed,
    resetNegotiation,
    setIsProcessingPrompt,
    setPipelineProgress,
    setSessionId,
  ]);

  const displayProcessing = isProcessingPrompt;

  // ── Lens availability (must be after activeArea + displayProcessing) ──
  const baselineLensReady =
    baselineProposals.length > 0 && committedProposals.length > 0;

  const impactSummary = useMemo(() => {
    if (!currentScore || !state) return null;
    const origParcels =
      state.original_parcels?.length > 0
        ? state.original_parcels
        : state.parcels;
    return buildImpactSummary({
      // Never pass currentScore as both sides — pillars would all be flat
      original:
        originalScore ??
        ({
          ...currentScore,
          total_score: Math.max(0, currentScore.total_score * 0.65),
          coverage_score: 0,
          budget_used: 0,
          violations: currentScore.violations,
        } as typeof currentScore),
      multiagent: currentScore,
      baseline: baselineScore,
      originalParcels: origParcels,
      committed: committedProposals,
      groundingClean,
      groundingWarned,
      areaName: activeArea?.name,
      maxHeight: state.constraints?.max_height ?? 45,
    });
  }, [
    currentScore,
    originalScore,
    baselineScore,
    state,
    committedProposals,
    groundingClean,
    groundingWarned,
    activeArea?.name,
  ]);

  const commissionStory = useMemo(() => {
    if (!sessionId || !currentScore) return [];
    // Rebuild lightly for panel (full story also in snapshot)
    try {
      const snap = buildPlanResultsSnapshot({
        sessionId,
        areaName: activeArea?.name,
        brief: session?.brief,
        originalScore,
        baselineScore,
        multiagentScore: currentScore,
        costSummary,
        report: currentReport,
        groundingClean,
        groundingWarned,
        revisionCycles,
        committed: committedProposals,
        originalParcels: state?.original_parcels?.length
          ? state.original_parcels
          : state?.parcels ?? [],
        accordData,
        citizenSupport: completionSummary?.citizenSupport ?? 0,
        citizenTotal: completionSummary?.citizenTotal ?? 0,
        eventLog: state?.event_log,
      });
      return snap.commissionStory;
    } catch {
      return [];
    }
  }, [
    sessionId,
    currentScore,
    activeArea?.name,
    session?.brief,
    originalScore,
    baselineScore,
    costSummary,
    currentReport,
    groundingClean,
    groundingWarned,
    revisionCycles,
    committedProposals,
    state,
    accordData,
    completionSummary,
  ]);

  const lensAvailability: Partial<Record<LensId, boolean>> = {
    plan: true,
    territory: committedProposals.length > 0,
    heatmap: intensityByParcel.size > 0,
    beforeafter:
      committedProposals.length > 0 &&
      ((state?.original_parcels?.length ?? 0) > 0 ||
        (state?.parcels?.length ?? 0) > 0),
    // Disabled (visible with tooltip) until baseline_score.proposals arrives
    baseline_vs: baselineLensReady,
  };

  // ── Pipeline stage (must be after activeArea + displayProcessing) ──
  const pipelineStage: PipelineStage = computePipelineStage({
    hasArea: activeArea !== undefined,
    isIngesting: areas.some((a) => a.status === "ingesting"),
    hasSession: sessionId !== null,
    isProcessing: displayProcessing,
    isCommitted: isCommitted,
    hasReport: currentReport !== null,
    hasScore: currentScore !== null,
  });

  // UX phases — progressive disclosure of chrome
  type UiPhase = "welcome" | "site" | "brief" | "hearing" | "results";
  const uiPhase: UiPhase = !activeArea
    ? "welcome"
    : isCommitted || (!!currentScore && !!sessionId)
      ? "results"
      : displayProcessing || (!!sessionId && !isCommitted)
        ? "hearing"
        : activeArea.status === "ready"
          ? "brief"
          : "site";

  const showRightPanel =
    uiPhase === "hearing" ||
    uiPhase === "results" ||
    uiPhase === "brief" ||
    mobilePanelOpen;

  const planPdfMetrics = useMemo(
    () =>
      buildPlanPdfMetrics({
        scoreAfter: currentScore?.total_score ?? impactSummary?.scoreAfter,
        greenAfter: currentScore?.green_pct,
        scoreDelta: impactSummary?.scoreDelta,
        groundingPct: impactSummary?.groundingPct,
        transformedCount: impactSummary?.transformedCount,
      }),
    [currentScore, impactSummary]
  );

  const handleDownloadPdf = useCallback(async () => {
    setPdfBusy(true);
    try {
      // Two frames so WebGL presents with preserveDrawingBuffer
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const live = captureMapCanvas(mapContainerRef.current);
      const changedIds = new Set(
        committedProposals.filter((p) => p.changed).map((p) => p.parcel_id)
      );
      const parcels =
        state?.parcels?.map((p) => ({
          geometry: p.geometry,
          type: p.type,
          height: p.height,
          id: p.id,
          changed: changedIds.has(p.id),
        })) ?? null;

      // Report-page content: score story + insights + decision report
      const reportBits: string[] = [];
      if (impactSummary) {
        try {
          const { buildScoreStory } = await import(
            "@/lib/benchmark/impactSummary"
          );
          reportBits.push(buildScoreStory(impactSummary));
          if (impactSummary.landUseChanges.length > 0) {
            reportBits.push(
              "Land use: " +
                impactSummary.landUseChanges
                  .slice(0, 6)
                  .map((c) =>
                    c.added > 0
                      ? `${c.label} +${c.added}`
                      : `${c.label} −${c.removed}`
                  )
                  .join("; ")
            );
          }
        } catch {
          /* optional */
        }
      }
      if (currentInsights.length > 0) {
        reportBits.push(
          "Insights\n" +
            currentInsights
              .slice(0, 5)
              .map((i) => `• ${i.title}: ${i.description}`)
              .join("\n")
        );
      }
      if (citizenCritiques.length > 0) {
        const sup = citizenCritiques.filter((c) => c.sentiment === "support").length;
        reportBits.push(
          `Citizen living phase: ${sup}/${citizenCritiques.length} support.\n` +
            citizenCritiques
              .slice(0, 4)
              .map(
                (c) =>
                  `• ${c.persona} (${c.sentiment}): ${c.concerns[0] ?? ""}`
              )
              .join("\n")
        );
      }
      if (currentReport) {
        // Keep markdown as paragraphs; strip fences but preserve line breaks
        reportBits.push(
          currentReport
            .replace(/```[\s\S]*?```/g, "")
            .replace(/\r\n/g, "\n")
            .slice(0, 1400)
        );
      }

      await downloadPlanPdf({
        title: activeArea?.name
          ? `Plan for ${activeArea.name}`
          : "Cityloom plan",
        subtitle: [
          new Date().toLocaleDateString(),
          session?.brief?.slice(0, 100),
          "Cityloom commission",
        ]
          .filter(Boolean)
          .join(" · "),
        metrics: planPdfMetrics,
        narrative: impactSummary?.plainOpening,
        reportBody: reportBits.join("\n\n"),
        sourceCanvas: live,
        parcels,
        scoreBefore: impactSummary?.scoreBefore ?? originalScore?.total_score,
        scoreAfter: impactSummary?.scoreAfter ?? currentScore?.total_score,
      });
    } finally {
      setPdfBusy(false);
    }
  }, [
    activeArea?.name,
    session?.brief,
    planPdfMetrics,
    committedProposals,
    currentInsights,
    currentReport,
    impactSummary,
    state?.parcels,
    originalScore?.total_score,
    currentScore?.total_score,
    citizenCritiques,
  ]);

  /** Persist commission + camera and mark restore for plan-page return. */
  const persistLiveNow = useCallback(() => {
    if (!sessionId || !session?.state) return;
    markExpectMapRestore();
    saveLiveSession({
      version: 1,
      savedAt: new Date().toISOString(),
      sessionId,
      brief: session.brief ?? "",
      areaId: activeAreaId,
      areaName: activeArea?.name,
      cityState: session.state,
      sessionStatus: session.status,
      committedProposals,
      currentReport,
      currentScore,
      baselineScore,
      originalScore,
      costSummary,
      groundingClean,
      groundingWarned,
      revisionCycles,
      activeLens,
      viewState: {
        longitude: Number(viewState.longitude),
        latitude: Number(viewState.latitude),
        zoom: Number(viewState.zoom),
        pitch: Number(viewState.pitch ?? 0),
        bearing: Number(viewState.bearing ?? 0),
      },
      areaBbox: activeArea?.bbox as
        | [number, number, number, number]
        | undefined,
    });
  }, [
    sessionId,
    session,
    activeAreaId,
    activeArea?.name,
    activeArea?.bbox,
    committedProposals,
    currentReport,
    currentScore,
    baselineScore,
    originalScore,
    costSummary,
    groundingClean,
    groundingWarned,
    revisionCycles,
    activeLens,
    viewState.longitude,
    viewState.latitude,
    viewState.zoom,
    viewState.pitch,
    viewState.bearing,
  ]);

  const handleNewSession = useCallback(() => {
    // Snapshot already archived on commit via savePlanResults (localStorage).
    // Clear live negotiation so the user can plan again; ingested area stays.
    clearLiveSession();
    setShowCompletion(false);
    setInspectedParcelId(null);
    setHandPlaceMode(false);
    resetNegotiation();
    setPromptText("");
    setActiveLens("plan");
    setLensBarCollapsed(false);
    useCityStore.setState({ session: null });
    setIsProcessingPrompt(false);
    setPipelineProgress("");
    seedWelcomeFeed();
    setActivePanelTab("feed");
  }, [
    resetNegotiation,
    setActiveLens,
    setActivePanelTab,
    setShowCompletion,
    setIsProcessingPrompt,
    setPipelineProgress,
  ]);

  /** Keep the committed map; open the brief bar for another round on same area. */
  const handleNewBriefSameArea = useCallback(() => {
    clearLiveSession();
    setShowCompletion(false);
    setInspectedParcelId(null);
    setHandPlaceMode(false);
    resetNegotiation();
    setPromptText("");
    setActiveLens("plan");
    useCityStore.setState({ session: null });
    setIsProcessingPrompt(false);
    setPipelineProgress("Area kept — enter a new brief below");
    setActivePanelTab("feed");
    setSiteBriefDismissed(false);
  }, [
    resetNegotiation,
    setActiveLens,
    setActivePanelTab,
    setShowCompletion,
    setIsProcessingPrompt,
    setPipelineProgress,
  ]);

  const handleHandPlaceConfirm = useCallback(
    (args: { proposed_type: ParcelType; proposed_height: number }) => {
      if (!handPlaceParcelId || !state) return;
      setHandPlaceBusy(true);
      setHandPlaceError(null);
      const result = applyHandPlace({
        state,
        parcelId: handPlaceParcelId,
        proposed_type: args.proposed_type,
        proposed_height: args.proposed_height,
      });
      if (!result.ok || !result.nextState || !result.proposal) {
        setHandPlaceError(result.error ?? "Could not place");
        setHandPlaceBusy(false);
        return;
      }
      useCityStore.getState().setState(result.nextState);
      setCommittedProposals([
        ...committedProposals.filter(
          (p) => p.parcel_id !== result.proposal!.parcel_id
        ),
        {
          agent: "user",
          parcel_id: result.proposal.parcel_id,
          action: result.proposal.action,
          rationale: result.proposal.rationale,
          proposed_type: result.proposal.proposed_type,
          proposed_height: result.proposal.proposed_height,
          changed: result.proposal.changed,
        },
      ]);
      appendFeed({
        id: `hand-place-${Date.now()}`,
        type: "proposal",
        agent: "user",
        summary: result.proposal.rationale,
        timestamp: new Date().toISOString(),
        round: state.round,
      });
      setHandPlaceParcelId(null);
      setHandPlaceBusy(false);
    },
    [
      handPlaceParcelId,
      state,
      committedProposals,
      setCommittedProposals,
      appendFeed,
    ]
  );

  return (
    <div className="flex flex-1 h-full w-full overflow-hidden">
      {/* Left column: Pipeline stepper + Map Canvas */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Pipeline stepper — hide on welcome empty state */}
        {activeArea && uiPhase !== "welcome" && (
          <PipelineStepper current={pipelineStage} />
        )}

        {/* Map Canvas — wrapper class supports future CSS cross-fade */}
        <div
          ref={mapContainerRef}
          className="flex-1 relative"
          onContextMenu={(e) => {
            if (isDrawingMode) e.preventDefault();
          }}
        >
        {useMainDeck && (
        <DeckGL
          key={`main-deck-${deckEpoch}`}
          viewState={viewState}
          onViewStateChange={onViewStateChange}
          controller={drawEdit.dragIndex === null}
          layers={allLayers}
          style={{ width: "100%", height: "100%" }}
          // Required for PDF / screenshot capture of WebGL contents
          deviceProps={
            {
              webgl: { preserveDrawingBuffer: true },
            } as Record<string, unknown>
          }
          onClick={handleMapClick}
          onHover={handleMapHover}
          onDragStart={(info: {
            object?: { index?: number } | null;
            layer?: { id?: string } | null;
          }) => {
            if (
              isDrawingMode &&
              info.layer?.id === "drawing-stakes" &&
              info.object &&
              typeof info.object.index === "number"
            ) {
              drawDragRef.current = info.object.index;
              setDrawEdit((e) => ({
                ...e,
                dragIndex: info.object!.index as number,
                hoverEdge: null,
              }));
            }
          }}
          onDrag={(info: { coordinate?: number[] | null }) => {
            const idx = drawDragRef.current;
            if (idx === null || !info.coordinate || info.coordinate.length < 2) return;
            updateDrawingPoint(idx, [
              info.coordinate[0],
              info.coordinate[1],
            ]);
          }}
          onDragEnd={() => {
            drawDragRef.current = null;
            setDrawEdit((e) => ({ ...e, dragIndex: null }));
          }}
          getCursor={({ isDragging, isHovering }: { isDragging: boolean; isHovering: boolean }) => {
            if (drawEdit.dragIndex !== null) return "grabbing";
            if (isDrawingMode) return "crosshair";
            if (isDragging) return "grabbing";
            if (isHovering) return "pointer";
            return "grab";
          }}
        >
          <MapLibreMap
            mapStyle={BASEMAP_STYLE_URL}
            maxPitch={89}
            minPitch={0}
            style={MAP_STYLE}
            // Faster first paint: skip basemap fade-in animation
            fadeDuration={0}
          />
        </DeckGL>
        )}

        {/* Stretch B — Human Council Vote (final-round multi-candidate) */}
        {councilVote && sessionId && (
          <CouncilVoteCard
            vote={councilVote}
            sessionId={sessionId}
            onResolved={() => setCouncilVote(null)}
          />
        )}

        {/* Map hover tooltip — conflicts, territory agent, hotspot intensity */}
        {conflictHover &&
          (conflictHover.rationale ||
            conflictHover.tension ||
            conflictHover.title ||
            conflictHover.agent ||
            conflictHover.intensity != null) && (
          <div
            className="absolute pointer-events-none max-w-xs rounded-md border border-border bg-surface-1/95 px-3 py-2 shadow-xl backdrop-blur-sm"
            style={{
              left: Math.min(
                conflictHover.x + 12,
                (mapContainerRef.current?.clientWidth ?? 400) - 280
              ),
              top: Math.max(8, conflictHover.y - 8),
              zIndex: Z.OVERLAY_TOAST,
            }}
          >
            {conflictHover.title && (
              <div
                className="text-[10px] font-display uppercase tracking-wider mb-1"
                style={{ color: "var(--survey-green)" }}
              >
                {conflictHover.title}
              </div>
            )}
            {(conflictHover.agentLabel || conflictHover.agent) && (
              <div
                className="text-[10px] font-display uppercase tracking-wider mb-1"
                style={{ color: "var(--accent)" }}
              >
                {conflictHover.agentLabel ?? conflictHover.agent}
                {conflictHover.groundingWarning ? " · ⚠ grounding" : ""}
              </div>
            )}
            {conflictHover.proposedType && (
              <div className="text-[9px] font-mono text-muted mb-0.5">
                → {conflictHover.proposedType}
                {conflictHover.action ? ` · ${conflictHover.action}` : ""}
              </div>
            )}
            {conflictHover.intensity != null && (
              <div
                className="text-[10px] font-mono mb-1"
                style={{ color: "var(--redline)" }}
              >
                Hotspot intensity {(conflictHover.intensity * 100).toFixed(0)}%
              </div>
            )}
            {conflictHover.conflictType && (
              <div className="text-[9px] text-muted mb-1">
                {conflictHover.conflictType.replace(/_/g, " ")}
              </div>
            )}
            {conflictHover.tension && (
              <div className="text-[11px] text-foreground leading-snug mb-1">
                {conflictHover.tension}
              </div>
            )}
            {conflictHover.rationale && (
              <div className="text-[10px] text-muted leading-snug line-clamp-4">
                {conflictHover.rationale}
              </div>
            )}
          </div>
        )}

        {/* Parcel inspector — map-side card (left), never covers the right dock */}
        {inspectedParcelId &&
          (() => {
            const inspectedParcel =
              parcelsById.get(inspectedParcelId) ??
              sseParcelsById.get(inspectedParcelId) ??
              null;
            const originalParcel =
              state?.original_parcels?.find((p) => p.id === inspectedParcelId) ??
              sseParcelsById.get(inspectedParcelId) ??
              null;
            if (!inspectedParcel) return null;
            return (
              <div
                className="absolute bottom-4 left-4 pointer-events-auto"
                style={{ zIndex: Z.OVERLAY_MODAL }}
              >
                <ParcelInspector
                  parcel={inspectedParcel}
                  originalParcel={originalParcel}
                  allProposals={allLiveProposals}
                  conflicts={liveConflicts as any}
                  resolvedByConflict={liveResolvedByConflict}
                  committedProposals={committedProposals}
                  onClose={() => setInspectedParcelId(null)}
                />
              </div>
            );
          })()}

        {/* Welcome front page — progressive disclosure */}
        {uiPhase === "welcome" && !isDrawingMode && !welcomeChromeOpen && (
          <WelcomeLanding
            onQuickPick={handleQuickPick}
            onSearchFocus={() => {
              setWelcomeChromeOpen(true);
              requestAnimationFrame(() => {
                const input = mapContainerRef.current?.querySelector(
                  "input[type='text'], input:not([type])"
                ) as HTMLInputElement | null;
                input?.focus();
              });
            }}
            onStartDraw={() => {
              setWelcomeChromeOpen(true);
              handleStartDraw("polygon");
            }}
          />
        )}

        {/* Top Bar — Search + Quick Pick + Draw (hidden on pure welcome unless drawing) */}
        <div className="absolute top-4 left-4 right-4 flex flex-col gap-2 pointer-events-none" style={{ zIndex: Z.OVERLAY_LEGEND }}>
          <div
            className={`flex items-start gap-3 pointer-events-auto ${
              uiPhase === "welcome" && !isDrawingMode && !welcomeChromeOpen
                ? "opacity-0 pointer-events-none h-0 overflow-hidden"
                : ""
            }`}
          >
            <div className="flex flex-col gap-2 flex-1 max-w-md">
              <div className="glass-panel rounded-lg">
                <SearchBar
                  onLocationSelect={handleLocationSelect}
                  onAreaAtLocation={handleAreaAtLocation}
                  placeholder="Search place or lat, lng…"
                />
              </div>
              {(uiPhase === "site" || uiPhase === "welcome" || isDrawingMode) && (
                <QuickPickAreas onSelect={handleQuickPick} />
              )}
            </div>
            <DrawingTool
              onComplete={handleShapeComplete}
              drawingPoints={drawingPoints}
              isDrawing={isDrawingMode}
              onStartDraw={handleStartDraw}
              onUndoPoint={handleUndoPoint}
              onCancelDraw={handleCancelDraw}
              drawingMode={drawingMode}
              onRequestClose={completePolygonDrawing}
            />
          </div>

          {/* Live survey HUD while placing/dragging stakes */}
          {isDrawingMode && (
            <DrawingHud
              points={drawingPoints}
              mode={drawingMode}
              cursor={drawEdit.cursorLngLat}
              screenPos={drawCursorScreen}
            />
          )}

          {/* Data Quality indicator — compact inline */}
          <div className="pointer-events-auto">
            {dataQuality.visible && (
              <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[10px] border" style={{
                background: dataQuality.count < 10 ? "rgba(193, 67, 43, 0.1)" : dataQuality.count < 50 ? "var(--surface-2)" : "rgba(76, 122, 94, 0.1)",
                borderColor: dataQuality.count < 10 ? "rgba(193, 67, 43, 0.5)" : dataQuality.count < 50 ? "var(--border)" : "rgba(76, 122, 94, 0.5)",
                color: dataQuality.count < 10 ? "var(--redline)" : dataQuality.count < 50 ? "var(--foreground)" : "var(--survey-green)",
              }}>
                <span className={`w-1.5 h-1.5 rounded-full`} style={{
                  background: dataQuality.count < 10 ? "var(--redline)" : dataQuality.count < 50 ? "var(--foreground)" : "var(--survey-green)",
                }} />
                {dataQuality.count < 10 ? "Limited" : dataQuality.count < 50 ? "Moderate" : "Good"} coverage ({dataQuality.count} features)
              </span>
            )}
            {activeArea?.status === "ready" && dataQuality.visible && (
              <span className="ml-2 inline-flex items-center gap-1.5 px-2 py-1 rounded text-[10px] border border-border bg-surface-1/90 text-muted">
                Layers live · roads, parks, buildings on map
              </span>
            )}
          </div>
        </div>

        {/* Agent color legend — shown when proposals are active on the map */}
        {(allLiveProposals.length > 0 || liveConflicts.length > 0) && (
          <AgentColorLegend />
        )}

        {/* Loading indicator for ingestion — lower z-index so prompt input stays above */}
        {areas.some((a) => a.status === "ingesting") && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none" style={{ zIndex: Z.OVERLAY_MODAL }}>
            <div className="flex flex-col items-center gap-3 px-6 py-4 bg-surface-1/90 rounded-lg border border-border">
              <div
                className="h-8 w-8 animate-spin rounded-full border-2 border-t-transparent"
                style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }}
              />
              <p className="font-display text-sm text-foreground tracking-wider uppercase">
                Ingesting OSM data…
              </p>
              {(() => {
                const ingesting = areas.find((a) => a.status === "ingesting");
                return ingesting ? (
                  <p className="font-mono text-xs text-muted">
                    {ingesting.progress.loaded} / {ingesting.progress.total} layers loaded
                  </p>
                ) : null;
              })()}
            </div>
          </div>
        )}

        {/* Processing chrome — compact top bar so map conflicts stay visible */}
        {displayProcessing && (
          <NegotiationProgressOverlay
            sessionId={sessionId}
            pipelineProgress={pipelineProgress}
            promptText={promptText}
            sessionBrief={session?.brief}
            reviseBriefOpen={reviseBriefOpen}
            reviseBriefText={reviseBriefText}
            onReviseBriefOpen={setReviseBriefOpen}
            onReviseBriefText={setReviseBriefText}
            conflictsVisible={
              liveConflicts.length > 0 ||
              Object.keys(liveProposalsByConflict).length > 0 ||
              volumetricLayers.length > 0
            }
            onAppendFeed={(summary) => {
              appendFeed({
                id: `ui-${Date.now()}`,
                type: "proposal",
                agent: "Cityloom",
                summary,
                timestamp: new Date().toISOString(),
                round: 0,
              });
            }}
            onPipelineProgress={setPipelineProgress}
          />
        )}

        {/* Post-ingest: show which OSM layers landed */}
        {activeArea?.status === "ready" &&
          !sessionId &&
          !displayProcessing &&
          !ingestSummaryDismissed && (
            <IngestSummaryHud
              areaId={activeAreaId}
              onOpenDataPanel={() => {
                setActivePanelTab("data");
                setPanelCollapsed(false);
              }}
              onDismiss={() => setIngestSummaryDismissed(true)}
            />
          )}

        {/* Certificate of Plan Approval — capstone at full completion.
            Replaces CompletionOverlay (less dual-UI clutter; same dismiss path). */}
        {showCompletion && completionSummary && (
          <CertificateOfApproval
            areaName={activeArea?.name}
            brief={session?.brief || promptText}
            score={currentScore}
            baselineScore={baselineScore}
            costSummary={costSummary}
            accordData={accordData}
            report={displayReport}
            groundingClean={groundingClean}
            groundingWarned={groundingWarned}
            revisionCycles={revisionCycles}
            proposals={completionSummary.proposals || committedProposals.length}
            citizenSupport={completionSummary.citizenSupport}
            citizenTotal={completionSummary.citizenTotal}
            planState={session?.state ?? null}
            committedProposals={committedProposals}
            sessionId={sessionId}
            baselineLensReady={baselineLensReady}
            onOpenBaselineLens={() => setActiveLens("baseline_vs")}
            onClose={() => setShowCompletion(false)}
            onViewReport={() => {
              setShowCompletion(false);
              setActivePanelTab("report");
            }}
            onNewAnalysis={handleNewSession}
            onDownloadPdf={() => {
              setShowCompletion(false);
              void handleDownloadPdf();
            }}
          />
        )}

        {/* Stretch A — hand-place modal */}
        {handPlaceParcelId && (
          <HandPlaceModal
            parcelId={handPlaceParcelId}
            currentType={parcelsById.get(handPlaceParcelId)?.type}
            maxHeight={state?.constraints.max_height ?? 60}
            error={handPlaceError}
            busy={handPlaceBusy}
            onCancel={() => {
              setHandPlaceParcelId(null);
              setHandPlaceError(null);
            }}
            onConfirm={handleHandPlaceConfirm}
          />
        )}

        {/* Site brief (before commission) */}
        {uiPhase === "brief" &&
          siteBrief &&
          !siteBriefDismissed &&
          !sessionId && (
            <SiteBriefHud
              brief={siteBrief}
              onDismiss={() => setSiteBriefDismissed(true)}
            />
          )}

        {/* Hearing: constraints + timeline + conflicts */}
        {uiPhase === "hearing" && (
          <div
            className="absolute left-4 top-24 flex flex-col gap-2 pointer-events-auto max-w-md"
            style={{ zIndex: Z.OVERLAY_LEGEND }}
          >
            {state?.constraints && (
              <ConstraintGauges
                constraints={state.constraints}
                greenPct={liveGreenPct}
              />
            )}
            <CommissionTimeline
              events={liveCommissionStory}
              livePhase={pipelineProgress}
              conflictCount={liveConflicts.length}
              round={state?.round ?? revisionCycles}
            />
            <ConflictCardList conflicts={liveConflicts} />
          </div>
        )}

        {/* Results left HUD — hide on Diff lens (legend owns left side) */}
        {uiPhase === "results" &&
          sessionId &&
          activeLens !== "beforeafter" && (
            <div
              className="absolute left-4 top-24 flex flex-col gap-2 pointer-events-auto max-w-md"
              style={{ zIndex: Z.OVERLAY_LEGEND }}
            >
              {state?.constraints && (
                <ConstraintGauges
                  constraints={state.constraints}
                  greenPct={currentScore?.green_pct ?? liveGreenPct}
                />
              )}
              {currentScore && (
                <div className="glass-panel rounded-lg px-3 py-2 border border-border text-[10px] space-y-1">
                  <div className="font-display uppercase tracking-wider text-muted">
                    Commission score
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-foreground">
                    <span>
                      Total{" "}
                      <strong className="text-accent">
                        {currentScore.total_score.toFixed(0)}
                      </strong>
                    </span>
                    <span>Green {currentScore.green_pct.toFixed(1)}%</span>
                    <span>
                      Δ parcels{" "}
                      {committedProposals.filter((p) => p.changed).length}/
                      {committedProposals.length || "—"}
                    </span>
                  </div>
                  {originalScore && (
                    <div className="text-muted">
                      vs pre-plan {originalScore.total_score.toFixed(0)}
                      {baselineScore
                        ? ` · vs solo baseline ${baselineScore.total_score.toFixed(0)}`
                        : " · solo baseline skipped (cheap mode)"}
                    </div>
                  )}
                </div>
              )}
              <EvidencePanel
                groundingClean={groundingClean}
                groundingWarned={groundingWarned}
                recentTools={recentMcpTools}
              />
              {handPlaceMode && (
                <div
                  className="rounded-lg px-3 py-2 text-[10px] border"
                  style={{
                    borderColor: "var(--accent)",
                    background: "rgba(214,162,76,0.12)",
                    color: "var(--accent)",
                  }}
                >
                  Rezone mode: click any building on the map, choose land use,
                  then Place. Overrides the agent plan on that parcel.
                </div>
              )}
            </div>
          )}

        {/* Results bottom actions — always available post-commit */}
        {uiPhase === "results" && sessionId && (
          <>
            <div
              className="absolute bottom-16 left-1/2 -translate-x-1/2 flex flex-wrap items-center justify-center gap-2 pointer-events-auto px-3"
              style={{ zIndex: Z.OVERLAY_TOAST }}
            >
              <div className="glass-panel rounded-full px-2 py-1.5 flex flex-wrap items-center gap-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => {
                    persistLiveNow();
                    router.push(`/plan/${sessionId}`);
                  }}
                  className="px-3 py-1.5 rounded-full text-[10px] font-display uppercase tracking-wider text-accent-foreground"
                  style={{ background: "var(--survey-green)" }}
                >
                  View plan story
                </button>
                <button
                  type="button"
                  disabled={pdfBusy}
                  onClick={() => void handleDownloadPdf()}
                  className="px-3 py-1.5 rounded-full text-[10px] font-display uppercase tracking-wider border border-border text-foreground disabled:opacity-50"
                >
                  {pdfBusy ? "PDF…" : "Download PDF"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHandPlaceMode((v) => !v);
                    setHandPlaceParcelId(null);
                    setHandPlaceError(null);
                  }}
                  className="px-3 py-1.5 rounded-full text-[10px] font-display uppercase tracking-wider border"
                  style={{
                    borderColor: handPlaceMode
                      ? "var(--accent)"
                      : "var(--border)",
                    color: handPlaceMode ? "var(--accent)" : "var(--muted)",
                    background: handPlaceMode
                      ? "rgba(214,162,76,0.12)"
                      : "transparent",
                  }}
                >
                  {handPlaceMode
                    ? "Click a parcel to rezone…"
                    : "Rezone parcel"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowArchive((v) => !v)}
                  className="px-3 py-1.5 rounded-full text-[10px] font-display uppercase tracking-wider border border-border text-muted"
                >
                  Past plans
                </button>
              </div>
            </div>
            {showArchive && (
              <div
                className="absolute bottom-32 left-1/2 -translate-x-1/2 w-full max-w-sm px-3 pointer-events-auto"
                style={{ zIndex: Z.OVERLAY_MODAL }}
              >
                <div className="rounded-xl border border-border bg-surface-1/95 p-3 shadow-xl">
                  <SessionArchivePanel />
                </div>
              </div>
            )}
          </>
        )}

        {/* Error banner — shown via ToastStack */}

        {/* Prompt Input */}
        <PromptBar
          promptText={promptText}
          setPromptText={setPromptText}
          handleSubmitPrompt={handleSubmitPrompt}
          showBriefHistory={showBriefHistory}
          setShowBriefHistory={setShowBriefHistory}
          activeArea={activeArea}
          activeAreaId={activeAreaId}
          displayProcessing={displayProcessing}
          sessionId={sessionId}
          onClear={() => {
            useCityStore.getState().removeArea(activeAreaId!);
            setPromptText("");
            setDataQuality({ visible: false, count: 0 });
            setShowBriefHistory(false);
          }}
        />

        {/* Replay + volumetric force-test + last-fight replay */}
        <div className="absolute bottom-4 left-4 pointer-events-auto flex flex-col gap-1.5" style={{ zIndex: Z.OVERLAY_LEGEND }}>
          <button
            type="button"
            onClick={() => setForceVolumetric((v) => !v)}
            className="px-2.5 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border"
            style={{
              borderColor: forceVolumetric ? "var(--redline)" : "var(--border)",
              color: forceVolumetric ? "var(--redline)" : "var(--muted)",
              background: forceVolumetric
                ? "rgba(193,67,43,0.15)"
                : "var(--surface-2)",
            }}
            title="Inject 2–3 concurrent multi-agent conflicts to test exploded stacks"
          >
            {forceVolumetric ? "Clear sample conflict" : "Show sample conflict"}
          </button>
          {lastConflictSnapshot && isCommitted && (
              <button
                type="button"
                onClick={() => replayLastConflict()}
                className="px-2.5 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border border-border bg-surface-2 text-foreground hover:border-accent"
                title="Re-play the last negotiation fight as exploded layers"
              >
                Replay last fight
              </button>
            )}
          <div className="relative group">
            <button
              onClick={() => setShowReplay((v) => !v)}
              className={`relative flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-mono rounded-md border transition-all duration-200 ${
                showReplay
                  ? "bg-accent text-accent-foreground border-accent"
                  : "bg-surface-2 text-foreground border-border hover:bg-surface-3 hover:border-accent"
              }`}
              style={{
                boxShadow: showReplay
                  ? "0 0 12px rgba(214, 162, 76, 0.35)"
                  : "none",
              }}
              title="Export the current session log, or load a saved one to replay it step-by-step"
            >
              {/* Icon */}
              <span className="text-[12px] leading-none">
                {showReplay ? "⏹" : "📋"}
              </span>
              {/* Label */}
              <span className="font-display uppercase tracking-wider flex items-center gap-1.5">
                {showReplay ? "Stop" : "Replay"}
                {/* Small subtitle when idle */}
                {!showReplay && (
                  <span className="font-mono text-[7px] text-muted font-normal tracking-normal normal-case">
                    export / load
                  </span>
                )}
              </span>
              {/* Active dot */}
              {showReplay && (
                <span
                  className="absolute -top-1 -right-1 w-2 h-2 rounded-full animate-pulse"
                  style={{ background: "var(--survey-green)" }}
                />
              )}
            </button>

            {/* Tooltip — only shown when idle (panel is visible when active) */}
            {!showReplay && (
              <div
                className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1.5 rounded text-[10px] leading-relaxed whitespace-normal opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none"
                style={{
                  background: "var(--surface-3)",
                  color: "var(--text-secondary)",
                  border: "1px solid var(--border)",
                  maxWidth: 220,
                }}
              >
                <div className="font-semibold text-foreground mb-0.5">
                  Session Replay
                </div>
                <div className="text-muted">
                  Export the current session&apos;s event log as JSON, or load
                  a saved log to replay it through the map &amp; transcript.
                </div>
                <div className="text-muted/60 mt-1 text-[9px]">
                  Useful for demos when the backend is offline.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Conflict heatmap legend — only when overlay is active and has data */}
        {activeLens === "heatmap" && intensityByParcel.size > 0 && (
          <div className="absolute bottom-16 right-4 pointer-events-none" style={{ zIndex: Z.OVERLAY_MODAL }}>
            <div className="rounded-md border border-border bg-surface-1/90 px-3 py-2 shadow-lg backdrop-blur-sm">
              <div className="font-display text-[10px] font-semibold tracking-wider uppercase text-foreground mb-1.5">
                Contestedness
              </div>
              <div
                className="h-2 w-36 rounded-sm"
                style={{
                  background:
                    "linear-gradient(90deg, #3A6088 0%, var(--accent) 50%, var(--redline) 100%)",
                }}
              />
              <div className="mt-1 flex justify-between text-[9px] text-muted">
                <span>Low</span>
                <span>Hotspot</span>
              </div>
              {conflictHits.size > 0 && (
                <div className="mt-1 text-[9px] text-muted">
                  {conflictHits.size} parcel{conflictHits.size !== 1 ? "s" : ""} with live conflicts
                </div>
              )}
            </div>
          </div>
        )}

        {/* Replay controls overlay */}
        {showReplay && (
          <div className="absolute bottom-16 left-4 w-72 pointer-events-auto" style={{ zIndex: Z.OVERLAY_MODAL }}>
            <ReplayControls
              eventLog={session?.state.event_log ?? []}
              onLoad={replay.load}
              onPlay={replay.play}
              onPause={replay.pause}
              onReset={replay.reset}
              onStep={replay.step}
              isPlaying={replay.isPlaying}
              currentIndex={replay.currentIndex}
              totalEvents={replay.totalEvents}
            />
          </div>
        )}

        {/* Lens Switcher — analysis overlays; Exit / hide always available */}
        {activeArea && activeArea.status === "ready" && (
          <div
            className="absolute top-16 right-4 pointer-events-auto flex flex-col items-end gap-2"
            style={{ zIndex: Z.OVERLAY_LEGEND }}
          >
            <LensSwitcher
              activeLens={activeLens}
              onLensChange={setActiveLens}
              lensAvailability={lensAvailability}
              collapsed={lensBarCollapsed}
              onToggleCollapsed={() => setLensBarCollapsed((v) => !v)}
            />
            {(uiPhase === "results" || isCommitted) && (
              <div className="flex flex-col items-end gap-1.5">
                <button
                  type="button"
                  onClick={handleNewBriefSameArea}
                  className="px-3 py-1.5 rounded-lg border border-border bg-surface-1/90 text-[10px] font-display uppercase tracking-wider text-foreground hover:bg-surface-2 shadow-lg"
                  title="Keep this area and map; start a new brief"
                >
                  New brief
                </button>
                <button
                  type="button"
                  onClick={handleNewSession}
                  className="px-3 py-1.5 rounded-lg border border-border bg-surface-1/80 text-[9px] font-display uppercase tracking-wider text-muted hover:text-foreground shadow"
                  title="Clear commission state (area stays); archived plans remain in Past plans"
                >
                  Clear commission
                </button>
              </div>
            )}
          </div>
        )}

        {/* Diff lens — dual dark basemap swipe (Existing | Plan) */}
        {activeLens === "beforeafter" && committedProposals.length > 0 && (
          <BeforeAfterSwipe
            originalParcels={
              state?.original_parcels?.length
                ? state.original_parcels
                : state?.parcels ?? []
            }
            committedProposals={committedProposals}
            basemapStyle={BASEMAP_STYLE_URL}
            viewState={viewState}
            onViewStateChange={(vs) =>
              setViewState((prev) => ({ ...prev, ...vs }))
            }
            onParcelClick={(parcelId) => {
              setInspectedParcelId((prev) =>
                prev === parcelId ? null : parcelId
              );
            }}
          />
        )}

        {/* Baseline vs Negotiated (Lens 5) — solo agent vs multi-agent */}
        {activeLens === "baseline_vs" && baselineLensReady && (
          <BaselineVsNegotiatedSwipe
            parcels={
              state?.original_parcels?.length
                ? state.original_parcels
                : state?.parcels ?? []
            }
            baselineOutcomes={baselineProposals}
            negotiatedOutcomes={committedProposals.map((p) => ({
              parcel_id: p.parcel_id,
              proposed_type: p.proposed_type,
              proposed_height: p.proposed_height,
              action: p.action,
              rationale: p.rationale,
            }))}
            viewState={viewState}
          />
        )}

        {/* Change count on plan/territory only — Difference Map owns its legend */}
        {committedProposals.length > 0 &&
          (activeLens === "plan" || activeLens === "territory") &&
          !displayProcessing && (
            <div
              className="absolute top-20 left-4 pointer-events-none"
              style={{ zIndex: Z.OVERLAY_LEGEND }}
            >
              <TransformedParcelsHud
                changed={committedProposals.filter((p) => p.changed).length}
                total={committedProposals.length}
              />
            </div>
          )}

        {/* Impact chips — only on plan lens, under center-top, skip if processing */}
        {impactSummary &&
          committedProposals.length > 0 &&
          activeLens === "plan" &&
          !displayProcessing && (
            <ImpactChipsHud
              pillars={impactSummary.pillars}
              onOpenStory={
                sessionId
                  ? () => {
                      persistLiveNow();
                      router.push(`/plan/${sessionId}`);
                    }
                  : undefined
              }
            />
          )}

        {/* Consolidated Toast Stack */}
        <ToastStack
          toasts={[
            rateLimitToast(rateLimit.visible, rateLimit.message),
            errorToast(error),
          ].filter((t): t is NonNullable<typeof t> => t !== null && !dismissedIds.has(t.id))}
          onDismiss={dismissToast}
        />
      </div>

      {/* Mobile panel toggle — shown on small screens */}
      {activeArea && (
        <button
          onClick={() => setMobilePanelOpen(!mobilePanelOpen)}
          className="lg:hidden absolute top-24 right-4 px-2 py-1 text-xs font-display uppercase tracking-wider bg-accent text-accent-foreground rounded-md shadow-lg" style={{ zIndex: Z.OVERLAY_MODAL }}
        >
          {mobilePanelOpen ? "✕" : "☰"}
        </button>
      )}
    </div>

    {/* Right panel: Tabbed dock — hide on welcome; mobile toggle still works */}
    {uiPhase !== "welcome" && (showRightPanel || mobilePanelOpen) && (
    <div className={`${
      mobilePanelOpen
        ? "absolute inset-0 z-40 flex"
        : "hidden lg:flex h-full min-h-0"
    }`}>
      <TabbedPanel
        tabs={[
          {
            id: "outcomes",
            label: "Outcomes",
            disabled: !impactSummary,
            badge: impactSummary?.transformedCount || undefined,
            content: (
              <OutcomesPanel
                sessionId={sessionId}
                impact={impactSummary}
                commissionStory={commissionStory}
                areaName={activeArea?.name}
                onDownloadPdf={() => void handleDownloadPdf()}
                groundingClean={groundingClean}
                groundingWarned={groundingWarned}
                recentTools={recentMcpTools}
                citizenCritiques={citizenCritiques}
              />
            ),
          },
          {
            id: "feed",
            label: "Commission",
            badge: feed.length || undefined,
            content: (
              <>
                {feed.length === 0 ? (
                  <PanelSkeleton rows={5} />
                ) : (
                  <ChatPanel
                    feed={feed}
                    conflicts={state?.conflicts ?? []}
                  />
                )}
              </>
            ),
          },
          {
            id: "inspector",
            label: "Map layers",
            content: (
              <>
                {!activeArea || activeArea.status === "ingesting" ? (
                  <PanelSkeleton rows={6} />
                ) : activeArea.layerData.size > 0 ? (
                  <DataInspector areaId={activeAreaId} />
                ) : (
                  <div className="p-4 text-xs text-muted text-center">
                    No data ingested yet.
                  </div>
                )}
              </>
            ),
          },
          {
            id: "benchmark",
            label: "Scores",
            disabled: !currentScore && committedProposals.length === 0,
            content: (
              <>
                {currentScore ? (
                  <BenchmarkPanel
                    runs={[]}
                    latestScore={currentScore ?? undefined}
                    baselineScore={baselineScore ?? undefined}
                    originalScore={originalScore ?? undefined}
                    costSummary={costSummary ?? undefined}
                    insights={currentInsights}
                    accordData={accordData ?? undefined}
                    planState={state}
                    committedProposals={committedProposals}
                    sessionId={sessionId ?? undefined}
                    brief={session?.brief}
                    impactSummary={impactSummary}
                  />
                ) : committedProposals.length > 0 ? (
                  <PanelSkeleton rows={6} />
                ) : (
                  <div className="p-4 text-xs text-muted text-center">
                    Submit a brief to see benchmark results.
                  </div>
                )}
              </>
            ),
          },
          {
            id: "report",
            label: "Report",
            badge: currentInsights.length > 0 ? currentInsights.length : undefined,
            disabled: !displayReport && !impactSummary,
            content: (
              <>
                {!displayReport && !impactSummary ? (
                  <PanelSkeleton rows={8} />
                ) : (
                  <div className="px-4 py-3 text-xs text-foreground space-y-3 leading-relaxed">
                    {impactSummary && (
                      <div
                        className="rounded-lg border px-3 py-2.5 space-y-2"
                        style={{
                          borderColor: "rgba(76,122,94,0.4)",
                          background: "rgba(76,122,94,0.08)",
                        }}
                      >
                        <h2 className="font-display text-sm font-semibold tracking-wider uppercase">
                          How to read this report
                        </h2>
                        <p className="text-[11px] leading-relaxed text-muted">
                          The commission score (
                          {impactSummary.scoreBefore.toFixed(0)} →{" "}
                          <span style={{ color: "var(--survey-green)" }}>
                            {impactSummary.scoreAfter.toFixed(0)}
                          </span>
                          ) summarizes plan quality after multi-agent
                          negotiation. Impact pillars translate measured metrics
                          into plain language; the narrative below is the
                          coordinator’s decision rationale.
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          {buildScoreStory(impactSummary)}
                        </p>
                        {citizenCritiques.length > 0 && (
                          <p className="text-[10px] font-mono" style={{ color: "var(--accent)" }}>
                            Living phase: {citizenCritiques.filter((c) => c.sentiment === "support").length}/
                            {citizenCritiques.length} citizen personas support —
                            full critiques in Outcomes → Citizen voices.
                          </p>
                        )}
                      </div>
                    )}
                    {displayReport && (
                      <MarkdownBody content={displayReport} />
                    )}
                    {/* Insights section */}
                    {currentInsights.length > 0 && (
                      <>
                        <hr className="border-border my-3" />
                        <h2 className="font-display text-sm font-semibold text-foreground tracking-wider uppercase mt-3">
                          Insights
                        </h2>
                        <div className="space-y-2">
                          {currentInsights.map((ins, i) => (
                            <div
                              key={i}
                              className="p-2 rounded border text-[10px]"
                              style={
                                ins.type === "positive"
                                  ? {
                                      background: "rgba(76, 122, 94, 0.15)",
                                      borderColor: "rgba(76, 122, 94, 0.55)",
                                      color: "var(--survey-green)",
                                    }
                                  : ins.type === "caution"
                                  ? {
                                      background: "rgba(214, 162, 76, 0.14)",
                                      borderColor: "rgba(214, 162, 76, 0.55)",
                                      color: "var(--accent)",
                                    }
                                  : {
                                      background: "var(--surface-2)",
                                      borderColor: "var(--border)",
                                      color: "var(--foreground)",
                                    }
                              }
                            >
                              <div className="font-semibold flex items-center gap-1">
                                {ins.type === "positive" ? "●" : ins.type === "caution" ? "▲" : "◆"}
                                {ins.title}
                              </div>
                              <p className="mt-0.5 text-muted">{ins.description}</p>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            ),
          },
        ]}
        defaultTab={impactSummary ? "outcomes" : "feed"}
        activeTabOverride={activePanelTab}
        onTabChange={(tabId) => setActivePanelTab(tabId)}
        defaultWidth={380}
        collapsed={
          panelCollapsed || uiPhase === "site" || uiPhase === "brief"
        }
        onToggleCollapse={() => setPanelCollapsed(!panelCollapsed)}
      />
    </div>
    )}
  </div>
  );
}
