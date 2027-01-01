import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { ask } from "../store";
import { LABELS, pair } from "../geometry";
import { Result } from "../parts";

function Branch({ id, state, expected, depth = 0 }) {
  const dispatch = useDispatch();
  const key = `branch:${id}:${state.tick}:${state.cells}:${state.fault}`;
  const r = useSelector((s) => s.lab.results[key]);
  const [open, setOpen] = useState(depth === 0);
  useEffect(() => {
    if (open && !r)
      dispatch(ask({ as: key, path: `api/show/${id}/explore`, body: state }));
  }, [open, key]);
  return (
    <div className="branch">
      {depth > 0 && (
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Collapse" : "Expand"} beat {state.tick + 1}
        </button>
      )}
      {open && (
        <Result r={r}>
          {(d) =>
            !d.target ? (
              <p>
                {d.feasible
                  ? "Curtain: home, remaining cost (0, 0)."
                  : "Losing state: no instruction can be guaranteed."}
              </p>
            ) : (
              <>
                <p>
                  Beat {state.tick + 1}: send <b>{d.target.join(", ")}</b>,
                  guaranteed {pair(d.guaranteed)}. {d.possible} possible,{" "}
                  {d.admissible} guaranteed.
                  {expected && String(expected) !== String(d.target) && (
                    <mark>
                      {" "}
                      Changed after the stall: full execution would send{" "}
                      {expected.join(", ")}.
                    </mark>
                  )}
                </p>
                <ul>
                  {d.outcomes.map((o) => (
                    <li key={o.stall}>
                      <b>{o.label}</b> gives {o.next.cells.join(", ")};{" "}
                      {pair(o.immediate)} + {pair(o.continuation)} ={" "}
                      {pair(o.total)}
                      {String(o.total) === String(d.guaranteed) && (
                        <em> worst outcome</em>
                      )}
                      <Branch
                        id={id}
                        state={o.next}
                        depth={depth + 1}
                        expected={d.outcomes[0].nextTarget}
                      />
                    </li>
                  ))}
                </ul>
              </>
            )
          }
        </Result>
      )}
    </div>
  );
}
const Summary = ({ name, d }) => (
  <tr>
    <th scope="row">{name}</th>
    <td>
      {d.completed} of {d.traces}
    </td>
    <td>
      {d.uninterrupted?.completed ? pair(d.uninterrupted.total) : "stops"}
    </td>
    <td>
      {d.failures
        .map(
          (f) =>
            `${f.stall ? `stall ${f.stall.label} at beat ${f.stall.beat}` : "no stall"}: beat ${f.beat}, ${f.reason}`,
        )
        .join("; ") || "none"}
    </td>
  </tr>
);
export default function Policy({ id }) {
  const dispatch = useDispatch();
  const { view: v, head, score } = useSelector((s) => s.show);
  const results = useSelector((s) => s.lab.results);
  return (
    <>
      <h2>Guarantee from beat {v.tick}</h2>
      <p className="note">
        Costs are (energy, loss). Expanding a branch is private and never
        advances the show. Score {head.scoreId}, model {head.modelVersion} (
        {head.modelId}).
      </p>
      <Branch
        key={id + v.version}
        id={id}
        state={{ tick: v.tick, cells: v.cells, fault: v.fault }}
      />
      <h2>Compared with other directors</h2>
      <div className="row">
        <button
          onClick={() =>
            dispatch(ask({ as: "compare", path: `api/show/${id}/compare` }))
          }
        >
          Compare policies
        </button>
        <button
          onClick={() =>
            dispatch(
              ask({ as: "certificate", path: `api/show/${id}/certificate` }),
            )
          }
        >
          Build certificate
        </button>
      </div>
      <Result r={results.compare}>
        {(d) => (
          <div className="scroll" data-testid="compare">
            <table>
              <thead>
                <tr>
                  <th>Director</th>
                  <th>Traces finished</th>
                  <th>No stall</th>
                  <th>Failures</th>
                </tr>
              </thead>
              <tbody>
                <Summary name="Preferred policy" d={d.policy} />
                <Summary name="Fixed sequence" d={d.fixed} />
                <Summary name="Nearest next cue" d={d.greedy} />
              </tbody>
            </table>
            <p>
              {d.earliestDifference
                ? `Earliest difference: beat ${d.earliestDifference.beat}, after ${d.earliestDifference.after.label} stalls at beat ${d.earliestDifference.after.beat}. Fixed sends ${d.earliestDifference.fixed.join(", ")}; the policy sends ${d.earliestDifference.adaptive.join(", ")}.`
                : d.note}
            </p>
          </div>
        )}
      </Result>
      <Result r={results.certificate}>
        {(d) => (
          <p>
            {d.kind === "success"
              ? `Certificate for ${pair(d.value)} with ${Object.keys(d.policy).length} policy states.`
              : "Refutation graph."}{" "}
            <a
              download={`certificate-${d.scoreId}.json`}
              href={
                "data:application/json," + encodeURIComponent(JSON.stringify(d))
              }
            >
              Download certificate
            </a>
          </p>
        )}
      </Result>
      <p>
        Cubes {score.home.map((_, i) => LABELS[i]).join(", ")} must each return
        to cells {score.home.join(", ")}.
      </p>
    </>
  );
}
