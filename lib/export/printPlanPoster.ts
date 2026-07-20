/**
 * Optional browser print of the plan page HTML.
 * Prefer downloadPlanPdf() for one-click PDF export.
 */
export function printPlanPoster(elementId = "plan-summary"): void {
  if (typeof window === "undefined") return;

  const el = document.getElementById(elementId);
  if (!el) {
    window.print();
    return;
  }

  document.body.classList.add("printing-plan");
  const cleanup = () => {
    document.body.classList.remove("printing-plan");
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  window.print();
  setTimeout(cleanup, 2000);
}
