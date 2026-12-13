/** The pictures on the buttons: thick strokes, readable in a glance. Drawn for this game. */
const draw = (inner: string) =>
  `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ball = (x: number, y: number, r = 5.5) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

export const ICONS: Record<string, string> = {
  Pass: draw(`${ball(8, 26)}<path d="M20 26h20M32 17l9 9-9 9"/>`),
  Shoot: draw(`<path d="M7 38V11h34v27"/>${ball(24, 28, 7)}`),
  Through: draw(`<path d="M5 24h35M31 15l9 9-9 9M18 6v7M18 35v7"/>`),
  Long: draw(`${ball(7, 37)}<path d="M13 27C18 12 33 11 39 29M43 18l-3 12-11-4"/>`),
  Press: draw(`${ball(24, 24)}<path d="M5 13l9 11-9 11M43 13l-9 11 9 11"/>`),
  Tackle: draw(`<path d="M11 6l9 26h15"/>${ball(40, 18, 6)}`),
  Slide: draw(`<path d="M5 20l17 13h14M6 33h5M4 42h20"/>${ball(41, 22, 6)}`),
  Switch: draw(`<path d="M8 17h31l-8-9M40 31H9l8 9"/>`),
  Help: draw(`<circle cx="17" cy="14" r="6.5"/><path d="M5 40c1-13 23-13 24 0M39 13v14M32 20h14"/>`),
  OK: draw(`<path d="M8 26l11 11L41 12"/>`),
  Back: draw(`<path d="M41 24H10M21 11L8 24l13 13"/>`),
  // Round 7, section F: the Shoot button slid up (a ball lifted over a bar) and slid sideways (a ball bending in)
  Chip: draw(`<path d="M6 42C10 10 32 6 40 30"/><path d="M28 42h16"/>${ball(40, 33, 5)}`),
  Finesse: draw(`<path d="M8 40C26 38 36 28 37 11M29 15l8-6 5 9"/>${ball(8, 40, 5)}`),
};
