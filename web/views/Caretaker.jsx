import React, { useState } from "react";
import { LABELS, coord, pixelOn, project } from "../geometry";
import { Levels, Screen } from "../parts";

const HOME = [0, 2, 16],
  TARGET = [3, 2, 16],
  SEAL = [0, 1, 2];
export default function Caretaker() {
  const [stall, setStall] = useState(false);
  const after = stall ? HOME : TARGET;
  const a = project(HOME)[3],
    b = project(after)[3];
  const seen = [...new Set([...a, ...b])].sort((x, y) => x - y);
  const breach = SEAL.every((p) => seen.includes(p));
  const sums = (cells) =>
    cells.map((c, i) => {
      const [x, y, z] = coord(c);
      return (
        <li key={i}>
          {LABELS[i]} in cell {c}: {x} + {y} + 5 × {z} = {pixelOn(c, 3)}
        </li>
      );
    });
  return (
    <>
      <h2>The caretaker's photograph</h2>
      <p>
        A separate studio with cubes at 0, 2 and 16 and seal pixels 0, 1 and 2.
        A is told to move to cell 3. It is not connected to either public score.
      </p>
      <fieldset className="row">
        <legend>What did A do?</legend>
        <label>
          <input
            type="radio"
            checked={!stall}
            onChange={() => setStall(false)}
          />{" "}
          Moved to cell 3
        </label>
        <label>
          <input type="radio" checked={stall} onChange={() => setStall(true)} />{" "}
          Stalled in cell 0
        </label>
      </fieldset>
      <div className="grid three">
        <div>
          <Screen k={3} cells={HOME} seal={SEAL} title="Frame 0 alone" />
          <ul>{sums(HOME)}</ul>
        </div>
        <div>
          <Screen k={3} cells={after} seal={SEAL} title="Frame 1 alone" />
          <ul>{sums(after)}</ul>
        </div>
        <div>
          <Screen
            k={3}
            cells={after}
            previous={HOME}
            seal={SEAL}
            title="What the wall shows"
          />
          <p>{`{${a}} ∪ {${b}} = {${seen}}`}</p>
        </div>
      </div>
      <p role="status" data-testid="experiment">
        <b>
          {breach
            ? "The seal appears in the photograph, although neither frame contains it."
            : "The seal does not appear."}
        </b>
      </p>
      <div className="grid two">
        <Levels cells={after} planned={TARGET} title="Level" />
      </div>
      <h3>Why the operator's receipt matters</h3>
      <p>
        The wall keeps the last shadow for one more beat, so a photograph is two
        moments on top of each other. The instruction to A was the same in both
        cases. Only the operator's receipt says whether A really moved, and
        therefore which two moments were photographed. Without it, the picture
        cannot be explained.
      </p>
    </>
  );
}
