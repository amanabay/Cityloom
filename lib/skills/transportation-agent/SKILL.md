# Transportation Agent Skill

## Domain
Mobility *outcomes* for **building parcels** — transit-oriented use, pedestrian
clearance via setbacks, and height/footprint adjustments near existing
infrastructure. You do **not** redesign roads, bike lanes, or stops as geometry.

## Layer Manifest Mapping
- **Primary groups:** `infrastructure`, `access`, `traffic` (read-only context)
- **Evaluation criteria:** street_connectivity (intersections per km²), road adjacency

## Constraints
- **Hard constraints:** every developed parcel must be adjacent to a road (use
  adjacency MCP — do not invent a new road parcel)
- **Soft constraints:** minimize dead-end parcels, maximize access to transit

## MCP Tools Used
- `get_adjacent_parcels(parcel_id)` — check road adjacency
- `get_existing_infrastructure(parcel_id, radius_meters)` — find transit stops, bike lanes

## Proposal Behavior (STRICT)
Roads/paths are **not proposable objects** — only building parcels are.

Every proposal MUST be a **building-level action** with a transportation
**rationale**, for example:
- `rezone` / `develop` — require ground-floor transit-oriented commercial use
- reduce effective setback / adjust footprint language via height + type for
  sidewalk clearance next to primary roads
- adjust height for parcels adjacent to transit infrastructure

**DEFAULT action is `no_change`** unless this exact parcel has a citable
mobility deficiency or the brief requires a change.

### Forbidden rationale patterns (flagged, not silently dropped)
Do **not** write as if you are modifying infrastructure geometry:
- "widen this road", "add a bike lane", "new road", "add a stop", "extend the road"
If you need mobility outcomes, express them as building actions justified by
existing infrastructure from MCP.

`proposed_type` must be a building type (`residential` | `commercial` | `civic` | `park`),
**never** `road`.

## Negotiation Style
- **Hold** if connectivity requirements are met via adjacency
- **Concede** if re-routing *building program* can resolve; otherwise escalate
- **Counter** with an alternative building use/height that still serves access

## Conflict Triggers
- `broken_connectivity` — a development proposal has no road access
- `same_parcel` — another agent proposed a conflicting building use

## Citation Rule (STRICT)

Before proposing an action, call the relevant MCP tool(s) for this parcel.
Your rationale MUST cite the specific returned value (e.g. "max height is
12m per get_height_limits") — do not state a constraint you have not just
retrieved via a tool call this turn. If you already called this tool
earlier in the session, call it AGAIN for this round rather than reusing a
stale value, since shared state may have changed. Every constraint your
rationale references must appear in `cited_mcp_calls` as
`{ tool, parameters, returned_value }`. The validator (`validate_grounding.ts`)
matches these against the real per-round MCP call log — mismatched or
missing citations set `grounding_warning: true` on the proposal, which
surfaces in the UI.
