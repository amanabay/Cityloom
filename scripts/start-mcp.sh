#!/bin/bash
# ── Start both MCP servers ──────────────────────────────────────────────
# Launches the standalone Zoning and Parcel MCP servers as background
# processes.  Designed for the Docker CMD (supervised by Docker's restart)
# or local dev via `npm run dev:mcp`.
#
# Each server logs to stdout with a [MCP Zoning] / [MCP Parcel] prefix so
# combined output is unambiguous.

set -e

MCP_HOST="${MCP_HOST:-127.0.0.1}"
MCP_ZONING_PORT="${MCP_ZONING_PORT:-3101}"
MCP_PARCEL_PORT="${MCP_PARCEL_PORT:-3102}"
TSX="${TSX:-npx tsx}"

echo "[start-mcp] Starting Zoning MCP server on ${MCP_HOST}:${MCP_ZONING_PORT}..."
$TSX scripts/mcp-server-zoning.ts &
PID_ZONING=$!

echo "[start-mcp] Starting Parcel MCP server on ${MCP_HOST}:${MCP_PARCEL_PORT}..."
$TSX scripts/mcp-server-parcel.ts &
PID_PARCEL=$!

# Trap EXIT so a Ctrl-C / docker stop kills both children cleanly.
cleanup() {
  echo "[start-mcp] Shutting down MCP servers..."
  kill $PID_ZONING 2>/dev/null || true
  kill $PID_PARCEL 2>/dev/null || true
  wait $PID_ZONING 2>/dev/null || true
  wait $PID_PARCEL 2>/dev/null || true
  echo "[start-mcp] MCP servers stopped."
}
trap cleanup EXIT INT TERM

echo "[start-mcp] MCP servers running.  Waiting for completion..."
wait
