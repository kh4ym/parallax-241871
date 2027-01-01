import React, { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { ask } from "../store";
import { LABELS, pair } from "../geometry";
import { Result } from "../parts";

export default function Journal({ id, at, goTo }) {
  const dispatch = useDispatch();
  const { events, head } = useSelector((s) => s.show);
  const report = useSelector((s) => s.lab.results.report);
  useEffect(() => {
    dispatch(
      ask({
        as: "report",
        path: `api/show/${id}/report${at === null ? "" : "?at=" + at}`,
      }),
    );
  }, [id, at, head.version]);
  const payload = (c) =>
    c.target
      ? "target " + c.target.join(", ")
      : c.stall === undefined
        ? ""
        : c.stall < 0
          ? "full execution"
          : "stall " + LABELS[c.stall];
  return (
    <>
      <h2>Journal</h2>
      <p>
        {events.length
          ? `${events.length} accepted decisions.`
          : "No decision has been accepted yet."}{" "}
        {events.length > 0 && (
          <a
            download={id + ".json"}
            href={
              "data:application/json," +
              encodeURIComponent(JSON.stringify(events))
            }
          >
            Export journal
          </a>
        )}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Version</th>
              <th>Desk</th>
              <th>Action</th>
              <th>Detail</th>
              <th>Cells after</th>
              <th>Accepted</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.version} className={at === e.version ? "now" : ""}>
                <td>{e.version}</td>
                <td>{e.actor}</td>
                <td>{e.command.action}</td>
                <td>{payload(e.command)}</td>
                <td>{e.snapshot.cells.join(", ")}</td>
                <td>{new Date(e.at).toLocaleTimeString()}</td>
                <td>
                  <button onClick={() => goTo(e.version)}>Inspect</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>Critic's report</h2>
      <Result r={report}>
        {(d) => (
          <article className="report" data-testid="report">
            <p>
              <b>{d.score.title}</b>, show {d.show}, version {d.version},{" "}
              {d.phase}. Score {d.scoreId}; model {d.model.version} ({d.modelId}
              ); release {d.release}.
            </p>
            <p>
              Opening {d.score.home.join(", ")}; blocked{" "}
              {d.score.blocked.join(", ") || "none"}; seal{" "}
              {d.score.seal.join(", ")}.
              {d.parent && ` Revised from show ${d.parent}.`}
            </p>
            <p>
              <b>{d.audit.ok ? "Journal verified" : "Journal rejected"}</b>:{" "}
              {d.audit.ok
                ? `recalculation agrees with the stored state. Total ${pair(d.audit.total)}, guaranteed at most ${pair(d.audit.guaranteed)}.`
                : d.audit.reason}
            </p>
            <p data-testid="verdict">
              {d.audit.verdict === "preferred policy"
                ? "Every recorded beat follows the preferred policy."
                : d.audit.verdict === "valid alternative"
                  ? `Valid alternative performance: it first leaves the preferred policy at beat ${d.audit.firstAlternative}.`
                  : "Invalid performance."}
            </p>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Beat</th>
                    <th>Target</th>
                    <th>Outcome</th>
                    <th>Realised</th>
                    <th>Salt wall</th>
                    <th>Running total</th>
                    <th>Preferred</th>
                  </tr>
                </thead>
                <tbody>
                  {d.audit.beats.map((b) => (
                    <tr key={b.tick}>
                      <td>{b.tick}</td>
                      <td>{b.target.join(", ")}</td>
                      <td>
                        {b.stall < 0 ? "full" : "stall " + LABELS[b.stall]}
                      </td>
                      <td>{b.cells.join(", ")}</td>
                      <td>{b.wall.visible.join(", ")}</td>
                      <td>{pair(b.total)}</td>
                      <td>
                        {b.followed ? "followed" : b.preferred?.join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Policy comparison: the preferred policy finishes{" "}
              {d.comparison.policy.completed} of {d.comparison.policy.traces}{" "}
              traces, the fixed sequence {d.comparison.fixed.completed} of{" "}
              {d.comparison.fixed.traces}, and the nearest-cue director{" "}
              {d.comparison.greedy.completed} of {d.comparison.greedy.traces}.
            </p>
            <div className="row noprint">
              <button onClick={() => print()}>Print report</button>
              <a
                download={`report-${id}.json`}
                href={
                  "data:application/json," +
                  encodeURIComponent(JSON.stringify(d))
                }
              >
                Export report
              </a>
            </div>
          </article>
        )}
      </Result>
    </>
  );
}
