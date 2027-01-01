import React from "react";
import { LABELS, SCREENS, casters, coord, pixelOn } from "./geometry";

/** One projection. Cells are buttons so rays can be traced by keyboard. */
export function Screen({
  k,
  cells,
  previous,
  cue,
  seal,
  picked,
  onPick,
  title,
}) {
  const s = SCREENS[k];
  return (
    <figure className={"screen s" + k}>
      <figcaption>
        {title ?? s.name} <small>{s.rule}</small>
      </figcaption>
      <div
        className="pixels"
        style={{ gridTemplateColumns: `repeat(${s.width},1fr)` }}
      >
        {Array.from({ length: s.width * s.height }, (_, p) => {
          const now = casters(cells, k, p);
          const before = k === 3 && previous ? casters(previous, k, p) : [];
          const wanted = cue?.masks[k]?.includes(p);
          const wrong = cue && k < 3 && !!wanted !== !!now.length;
          const state = now.length
            ? before.length
              ? "in both frames"
              : "dark"
            : before.length
              ? "persists"
              : "light";
          const on =
            picked &&
            ((picked.k === k && picked.p === p) ||
              (picked.cube >= 0 &&
                cells[picked.cube] !== undefined &&
                pixelOn(cells[picked.cube], k) === p));
          return (
            <button
              type="button"
              key={p}
              className={[
                "px",
                now.length && "dark",
                !now.length && before.length && "ghost",
                before.length && now.length && k === 3 && "both",
                wanted && "wanted",
                wrong && "wrong",
                k === 3 && seal?.includes(p) && "seal",
                on && "on",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-pressed={!!on}
              aria-label={`${s.name} pixel ${p}, ${state}${now.length ? ", cast by " + now.join(" and ") : ""}${before.length ? ", previously " + before.join(" and ") : ""}`}
              onClick={() => onPick?.({ k, p, cube: -1 })}
            >
              <i>{p}</i>
              {now.join("") ||
                (before.length ? before.join("").toLowerCase() : "")}
            </button>
          );
        })}
      </div>
    </figure>
  );
}
export function Levels({
  cells,
  planned,
  blocked = [],
  picked,
  onPick,
  title = "Level",
}) {
  return [0, 1].map((z) => (
    <figure key={z} className="screen">
      <figcaption>
        {title} {z} <small>{z ? "cells 9 to 17" : "cells 0 to 8"}</small>
      </figcaption>
      <div className="pixels" style={{ gridTemplateColumns: "repeat(3,1fr)" }}>
        {Array.from({ length: 9 }, (_, i) => {
          const c = i + 9 * z;
          const at = cells.indexOf(c),
            to = planned ? planned.indexOf(c) : -1;
          const ray =
            picked &&
            ((picked.cube === at && at >= 0) ||
              (picked.cube < 0 && pixelOn(c, picked.k) === picked.p));
          return (
            <button
              type="button"
              key={c}
              className={[
                "px cell",
                at >= 0 && "cube c" + at,
                blocked.includes(c) && "blocked",
                ray && "on",
                to >= 0 && to !== at && "planned",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-label={`Cell ${c} at ${coord(c).join(", ")}${at >= 0 ? ", cube " + LABELS[at] : ""}${blocked.includes(c) ? ", blocked" : ""}${to >= 0 && to !== at ? ", planned for " + LABELS[to] : ""}`}
              onClick={() => onPick?.({ k: -1, p: -1, cube: at, cell: c })}
            >
              <i>{c}</i>
              {at >= 0
                ? LABELS[at]
                : blocked.includes(c)
                  ? "×"
                  : to >= 0
                    ? "→" + LABELS[to]
                    : ""}
            </button>
          );
        })}
      </div>
    </figure>
  ));
}
export const Result = ({ r, children }) =>
  !r ? null : r.status === "loading" ? (
    <p role="status" className="note">
      Calculating…
    </p>
  ) : r.status === "failed" ? (
    <div role="alert" className="note bad">
      {r.error?.message}
      {r.error?.details && (
        <ul>
          {[].concat(r.error.details).map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  ) : (
    children(r.data)
  );
export const TargetPicker = ({ value, onChange, blocked = [], from }) => (
  <div className="targets">
    {value.map((c, i) => (
      <label key={i}>
        {LABELS[i]}
        <select
          aria-label={`Cube ${LABELS[i]} target`}
          value={c}
          onChange={(e) =>
            onChange(value.map((v, j) => (j === i ? +e.target.value : v)))
          }
        >
          {Array.from({ length: 18 }, (_, n) => n).map((n) => (
            <option key={n} value={n}>
              {n}
              {blocked.includes(n)
                ? " (blocked)"
                : from?.[i] === n
                  ? " (stay)"
                  : ""}
            </option>
          ))}
        </select>
      </label>
    ))}
  </div>
);
