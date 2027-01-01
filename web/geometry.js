// Display geometry. The service remains the authority for every decision.
export const LABELS = ["A", "B", "C", "D"];
export const SCREENS = [
  { name: "East", width: 3, height: 2, rule: "x + 3z" },
  { name: "West", width: 3, height: 2, rule: "y + 3z" },
  { name: "Roof", width: 3, height: 3, rule: "x + 3y" },
  { name: "Salt wall", width: 5, height: 2, rule: "x + y + 5z" },
];
export const coord = (c) => [c % 3, Math.floor(c / 3) % 3, Math.floor(c / 9)];
export const pixelOn = (c, k) => {
  const [x, y, z] = coord(c);
  return [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z][k];
};
export const project = (cells) =>
  [0, 1, 2, 3].map((k) =>
    [...new Set(cells.map((c) => pixelOn(c, k)))].sort((a, b) => a - b),
  );
export const casters = (cells, k, p) =>
  LABELS.filter((_, i) => i < cells.length && pixelOn(cells[i], k) === p);
export const pair = (v) => (v ? `(${v[0]}, ${v[1]})` : "none");
