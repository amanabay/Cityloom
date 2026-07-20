/**
 * Ensure Cityloom display fonts are ready before canvas PDF compose.
 * Relies on families already loaded by the app shell (Big Shoulders, IBM Plex).
 */

let pending: Promise<boolean> | null = null;

const FACES = [
  "700 48px 'Big Shoulders'",
  "500 24px 'IBM Plex Sans'",
  "600 24px 'IBM Plex Sans'",
] as const;

export async function loadPosterFonts(): Promise<boolean> {
  if (pending) return pending;

  pending = (async () => {
    if (typeof document === "undefined" || !("fonts" in document)) {
      return false;
    }
    try {
      await Promise.all(FACES.map((face) => document.fonts.load(face)));
      return true;
    } catch {
      return false;
    }
  })();

  return pending;
}
