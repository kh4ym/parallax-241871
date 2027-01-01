const rows = [];
let seed = 27319;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let batch = 1; batch <= 140; batch++) {
  const offset = rand() - 0.5;
  for (let j = 0; j < 20; j++) {
    const contrast = Math.floor(rand() * 101),
      focus = Math.floor(rand() * 101),
      haze = Math.floor(rand() * 26);
    const p =
      1 /
      (1 +
        Math.exp(
          -(-3 + 0.043 * contrast + 0.034 * focus - 0.104 * haze + offset),
        ));
    rows.push({ batch, contrast, focus, haze, visible: +(rand() < p) });
  }
}
require("fs").writeFileSync("data/studio.json", JSON.stringify(rows, null, 2));
