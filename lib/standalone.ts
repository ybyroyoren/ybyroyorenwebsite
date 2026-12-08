/** True when the page runs from a home-screen icon (no browser address bar). Browser only. */
export function isStandaloneApp(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}
