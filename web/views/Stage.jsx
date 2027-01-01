import React, { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { ask, command, forget } from "../store";
import {
  LABELS,
  SCREENS,
  casters,
  coord,
  pair,
  pixelOn,
  project,
} from "../geometry";
import { Levels, Result, Screen, TargetPicker } from "../parts";

function Inspector({ cells, picked, onPick }) {
  if (!picked)
    return (
      <p className="note">
        Select a dark pixel to trace its ray, or a cube to see its shadows.
      </p>
    );
  if (picked.cube >= 0 && cells[picked.cube] !== undefined) {
    const i = picked.cube,
      rest = project(cells.filter((_, j) => j !== i));
    return (
      <div className="note" data-testid="inspector">
        <b>Cube {LABELS[i]}</b>, cell {cells[i]} at (
        {coord(cells[i]).join(", ")}).
        <ul>
          {SCREENS.map((s, k) => {
            const p = pixelOn(cells[i], k);
            return (
              <li key={k}>
                {s.name} pixel {p}:{" "}
                {rest[k].includes(p)
                  ? "stays dark without " + LABELS[i]
                  : "turns light without " + LABELS[i]}
                . Remaining dark: {rest[k].join(", ") || "none"}
              </li>
            );
          })}
        </ul>
        <small>
          Private preview of removing the cube. The show is unchanged.
        </small>
      </div>
    );
  }
  if (picked.k < 0) return <p className="note">Cell {picked.cell} is empty.</p>;
  const on = casters(cells, picked.k, picked.p);
  return (
    <p className="note" data-testid="inspector">
      <b>
        {SCREENS[picked.k].name} pixel {picked.p}
      </b>{" "}
      {on.length ? (
        <>
          is cast by{" "}
          {on.map((l) => (
            <button
              key={l}
              onClick={() => onPick({ cube: LABELS.indexOf(l), k: -1, p: -1 })}
            >
              {l} in cell {cells[LABELS.indexOf(l)]}
            </button>
          ))}
        </>
      ) : (
        "is light: no cube on this ray."
      )}
    </p>
  );
}
const names = (v, k, ps) =>
  ps.map((p) => `${p} (${casters(v, k, p).join("")})`).join(", ") || "none";

export default function Stage({ id, at, goTo }) {
  const dispatch = useDispatch();
  const { view: v, head, events, score, busy } = useSelector((s) => s.show);
  const role = useSelector((s) => s.session.user.role);
  const results = useSelector((s) => s.lab.results);
  const [picked, pick] = useState(null);
  const [target, setTarget] = useState(null);
  const [stall, setStall] = useState(-1);
  const [playing, play] = useState(false);
  const live = at === null;
  const beats = useMemo(
    () => [
      { version: 0, tick: 0 },
      ...events
        .filter((e) => e.command.action === "record")
        .map((e) => ({
          version: e.version,
          tick: e.snapshot.tick,
          stall: e.command.stall,
        })),
    ],
    [events],
  );
  useEffect(() => {
    setTarget(null);
    setStall(-1);
    dispatch(forget(["plan", "preview"]));
  }, [id, v.version]);
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      if (at !== null && at < head.version) goTo(at + 1);
      else play(false);
    }, 900);
    return () => clearTimeout(t);
  }, [playing, at, head.version]);
  const goal = target ?? v.cells;
  const send = (action, extra = {}) =>
    dispatch(
      command({
        id,
        body: {
          action,
          key: crypto.randomUUID(),
          version: head.version,
          ...extra,
        },
      }),
    );
  const movers = goal.map((c, i) => i).filter((i) => goal[i] !== v.cells[i]);
  const record = events.find(
    (e) => e.version === v.version && e.command.action === "record",
  );
  const queued =
    record && events.find((e) => e.version === v.version - 1)?.command.target;
  const planned = v.phase === "Pending" ? v.pending : queued;
  const cueNow = v.cue,
    showCue = cueNow ?? null;
  const p = results.preview?.status === "ready" ? results.preview.data : null;
  const plan = results.plan?.data;
  const canAct = live && !busy;
  return (
    <>
      <section className="status" aria-label="Show status">
        <strong data-testid="phase">{v.phase}</strong>
        <span data-testid="version">Version {v.version}</span>
        <span>
          Beat {v.tick} of {v.H}
        </span>
        <span>Energy {v.energy}</span>
        <span>Loss {v.loss}</span>
        <span>{v.fault ? "Stall used" : "One stall still possible"}</span>
        {v.phase === "Live" && v.tick < v.H && (
          <span data-testid="counts">
            {v.instructions.possible} possible, {v.instructions.admissible}{" "}
            guaranteed
          </span>
        )}
      </section>
      {!live && (
        <p className="pinned" role="status">
          Pinned at version {at}; the live show is at version {head.version}.{" "}
          <button onClick={() => goTo(null)}>Return to live</button>
        </p>
      )}
      <nav className="timeline" aria-label="Beat timeline">
        {Array.from({ length: v.H + 1 }, (_, t) => {
          const b = beats.find((x) => x.tick === t),
            cue = score.cues.find((c) => c.tick === t);
          return (
            <button
              key={t}
              disabled={!b}
              className={
                (v.tick === t ? "now " : "") + (b?.stall >= 0 ? "stalled" : "")
              }
              aria-current={v.tick === t ? "step" : undefined}
              onClick={() => goTo(b.version)}
            >
              {t}
              <small>
                {cue ? "cue" : t === 0 ? "home" : ""}
                {b?.stall >= 0 ? " stall " + LABELS[b.stall] : ""}
              </small>
            </button>
          );
        })}
      </nav>
      <div className="row">
        <button
          onClick={() => {
            play(false);
            goTo(Math.max(0, (at ?? head.version) - 1));
          }}
          disabled={(at ?? head.version) === 0}
        >
          Step back
        </button>
        <button
          onClick={() => {
            play(false);
            goTo(Math.min(head.version, (at ?? head.version) + 1));
          }}
          disabled={live || at >= head.version}
        >
          Step forward
        </button>
        <button
          onClick={() => {
            if (!playing) {
              if (at === null || at >= head.version) goTo(0);
              play(true);
            } else play(false);
          }}
          disabled={!head.version}
        >
          {playing ? "Pause" : "Replay"}
        </button>
        {!live && (
          <button
            onClick={() => {
              play(false);
              goTo(null);
            }}
          >
            Live
          </button>
        )}
      </div>
      <h2>Audience screens</h2>
      <div className="grid">
        {[0, 1, 2].map((k) => (
          <Screen
            key={k}
            k={k}
            cells={v.cells}
            cue={showCue}
            picked={picked}
            onPick={pick}
          />
        ))}
        <Screen
          k={3}
          cells={v.cells}
          previous={v.previous}
          seal={score.seal}
          picked={picked}
          onPick={pick}
        />
      </div>
      <p className="legend">
        <span>
          <b className="key dark" />
          dark
        </span>
        <span>
          <b className="key ghost" />
          persists from the last beat
        </span>
        <span>
          <b className="key wanted" />
          requested by the cue
        </span>
        <span>
          <b className="key seal" />
          seal pixel
        </span>
      </p>
      <p data-testid="wall">
        Salt wall: fresh in this frame only {names(v.cells, 3, v.wall.fresh)};
        persisting {names(v.previous ?? [], 3, v.wall.persisting)}; in both
        frames {names(v.cells, 3, v.wall.both)}.{" "}
        {v.breach ? "The seal is visible." : "The seal is not visible."}
      </p>
      {v.cue && (
        <p>
          {v.match
            ? "All three images match the cue at this beat."
            : "The cue at this beat is not matched."}
        </p>
      )}
      <div className="split">
        <section>
          <h2>Tower</h2>
          <div className="grid two">
            <Levels
              cells={v.cells}
              planned={planned}
              blocked={score.blocked}
              picked={picked}
              onPick={pick}
            />
          </div>
          {queued && (
            <p data-testid="moved">
              Planned {queued.join(", ")}; realised {v.cells.join(", ")}.{" "}
              {record.command.stall < 0
                ? "Full execution."
                : `${LABELS[record.command.stall]} stalled.`}{" "}
              Previous wall pose: {v.previous.join(", ")}.
            </p>
          )}
          <Inspector cells={v.cells} picked={picked} onPick={pick} />
        </section>
        <section>
          <h2>
            {
              {
                director: "Director's desk",
                operator: "Operator's desk",
                critic: "Critic's desk",
              }[role]
            }
          </h2>
          {role === "director" && v.phase === "Dark" && (
            <button
              className="primary"
              disabled={!canAct}
              onClick={() => send("open")}
            >
              Open show
            </button>
          )}
          {v.phase === "Pending" && (
            <div className="pending" data-testid="pending">
              <p>
                <b>Pending target {v.pending.join(", ")}</b>
              </p>
              <ul>
                {v.pending.map((c, i) => (
                  <li key={i}>
                    {LABELS[i]}:{" "}
                    {c === v.cells[i]
                      ? `stays in cell ${c}`
                      : `cell ${v.cells[i]} to cell ${c}`}
                  </li>
                ))}
              </ul>
              {role === "operator" ? (
                <div className="row">
                  <button
                    className="primary"
                    disabled={!canAct}
                    onClick={() => send("record", { stall: -1 })}
                  >
                    Full execution
                  </button>
                  {!v.fault &&
                    v.pending.map(
                      (c, i) =>
                        c !== v.cells[i] && (
                          <button
                            key={i}
                            disabled={!canAct}
                            onClick={() => send("record", { stall: i })}
                          >
                            Stall {LABELS[i]}
                          </button>
                        ),
                    )}
                </div>
              ) : (
                <p className="note">
                  Only the operator can record the outcome.
                </p>
              )}
            </div>
          )}
          {role === "director" && v.phase === "Live" && v.tick === v.H && (
            <button
              className="primary"
              disabled={!canAct}
              onClick={() => send("submit")}
            >
              Submit for review
            </button>
          )}
          {role === "critic" && v.phase === "Review" && (
            <p>
              Read the critic's report under Journal, then publish.{" "}
              <button
                className="primary"
                disabled={!canAct}
                onClick={() => send("publish")}
              >
                Publish
              </button>
            </p>
          )}
          {v.phase === "Published" && (
            <p>This show is published and can no longer change.</p>
          )}
          {v.tick < v.H && (
            <div className="preview">
              <h3>Private preview</h3>
              <TargetPicker
                value={goal}
                from={v.cells}
                blocked={score.blocked}
                onChange={(t) => {
                  setTarget(t);
                  setStall(-1);
                  dispatch(forget(["preview"]));
                }}
              />
              <label>
                Outcome{" "}
                <select
                  value={stall}
                  onChange={(e) => {
                    setStall(+e.target.value);
                    dispatch(forget(["preview"]));
                  }}
                >
                  <option value={-1}>Full execution</option>
                  {!v.fault &&
                    movers.map((i) => (
                      <option key={i} value={i}>
                        Stall {LABELS[i]}
                      </option>
                    ))}
                </select>
              </label>
              <div className="row">
                <button
                  onClick={() =>
                    dispatch(
                      ask({
                        as: "preview",
                        path: `api/show/${id}/check${at === null ? "" : "?at=" + at}`,
                        body: { target: goal, stall },
                      }),
                    )
                  }
                >
                  Preview
                </button>
                <button
                  onClick={() =>
                    dispatch(
                      ask({
                        as: "plan",
                        path: `api/show/${id}/plan${at === null ? "" : "?at=" + at}`,
                      }),
                    )
                  }
                >
                  Recommend
                </button>
                {role === "director" && v.phase === "Live" && (
                  <button
                    className="primary"
                    disabled={!canAct}
                    onClick={() => send("queue", { target: goal })}
                  >
                    Queue frame
                  </button>
                )}
              </div>
              <Result r={results.plan}>
                {(d) =>
                  d.target ? (
                    <p data-testid="plan">
                      Preferred target <b>{d.target.join(", ")}</b>, guaranteed{" "}
                      {pair(d.guaranteed)}.{" "}
                      <button
                        onClick={() => {
                          setTarget(d.target);
                          setStall(-1);
                        }}
                      >
                        Use it
                      </button>
                    </p>
                  ) : (
                    <p>No instruction can be guaranteed from here.</p>
                  )
                }
              </Result>
              <Result r={results.preview}>
                {() => (
                  <div className="ghosted" data-testid="preview">
                    <p>
                      <b>Preview only.</b>{" "}
                      {p.ok ? "This outcome is legal." : p.reason + "."}{" "}
                      {p.admissible
                        ? "The instruction keeps the guarantee."
                        : "The instruction is not admissible for live use."}
                    </p>
                    {p.realised && (
                      <>
                        <p>
                          Proposed {p.proposed.join(", ")}; realised{" "}
                          {p.realised.join(", ")}; instructed to move{" "}
                          {p.moving.join(", ") || "none"}; cost{" "}
                          {pair(p.immediate)}.
                        </p>
                        <div className="grid">
                          {[0, 1, 2, 3].map((k) => (
                            <Screen
                              key={k}
                              k={k}
                              cells={p.realised}
                              previous={v.cells}
                              seal={score.seal}
                              cue={score.cues.find(
                                (c) => c.tick === v.tick + 1,
                              )}
                            />
                          ))}
                        </div>
                        {p.cueDiff && (
                          <p>
                            {p.cueDiff
                              .map(
                                (d, k) =>
                                  `${SCREENS[k].name}: missing ${d.missing.join(", ") || "none"}, extra ${d.extra.join(", ") || "none"}`,
                              )
                              .join(". ")}
                            .
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </Result>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
