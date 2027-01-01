import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { ask, draft as setDraft } from "../store";
import { SCREENS, pair } from "../geometry";
import { Result } from "../parts";

const clean = (s) => ({
  title: s.title,
  home: s.home,
  blocked: s.blocked,
  seal: s.seal,
  haze: s.haze,
  cues: s.cues,
});
const toggle = (a, p) =>
  a.includes(p) ? a.filter((v) => v !== p) : [...a, p].sort((x, y) => x - y);

function CueScreens({ cue, edits = [], onToggle }) {
  return (
    <div className="grid three">
      {cue.masks.map((m, k) => (
        <figure key={k} className="screen">
          <figcaption>{SCREENS[k].name}</figcaption>
          <div
            className="pixels"
            style={{ gridTemplateColumns: "repeat(3,1fr)" }}
          >
            {Array.from({ length: SCREENS[k].height * 3 }, (_, p) => {
              const changed = edits.some(
                (e) => e.beat === cue.tick && e.screen === k && e.pixel === p,
              );
              return (
                <button
                  type="button"
                  key={p}
                  disabled={!onToggle}
                  className={
                    "px " +
                    (m.includes(p) ? "dark " : "") +
                    (changed ? "changed" : "")
                  }
                  aria-pressed={m.includes(p)}
                  aria-label={`Beat ${cue.tick} ${SCREENS[k].name} pixel ${p} ${m.includes(p) ? "dark" : "light"}${changed ? ", changed" : ""}`}
                  onClick={() => onToggle?.(k, p)}
                >
                  <i>{p}</i>
                </button>
              );
            })}
          </div>
        </figure>
      ))}
    </div>
  );
}
export default function Editor({ id, openShow }) {
  const dispatch = useDispatch();
  const { score, head } = useSelector((s) => s.show);
  const { draft, base, results } = useSelector((s) => s.lab);
  const role = useSelector((s) => s.session.user.role);
  const [text, setText] = useState("");
  const [bad, setBad] = useState("");
  const [name, setName] = useState("");
  const load = (s, from) => {
    dispatch(setDraft({ draft: clean(s), base: from }));
    setText(JSON.stringify(clean(s), null, 1));
    setBad("");
  };
  useEffect(() => {
    if (base !== head.scoreId) load(score, head.scoreId);
    else setText(JSON.stringify(draft, null, 1));
  }, [head.scoreId]);
  if (!draft) return null;
  const change = (d) => load(d, base);
  const parse = () => {
    try {
      change(JSON.parse(text));
      return true;
    } catch (e) {
      setBad("This is not valid JSON: " + e.message);
    }
  };
  const study = (as) =>
    dispatch(ask({ as, path: "api/lab/" + as, body: { score: draft } }));
  const proposal = results.concession?.data;
  const revised = proposal?.possible && {
    ...draft,
    cues: draft.cues.map((c) => ({
      ...c,
      masks: c.masks.map((m, k) =>
        proposal.edits
          .filter((e) => e.beat === c.tick && e.screen === k)
          .reduce((a, e) => toggle(a, e.pixel), m),
      ),
    })),
  };
  const made = async (as, path, body) => {
    const r = await dispatch(ask({ as, path, body }));
    if (!r.error) openShow(name);
  };
  const nameField = (
    <label>
      New show name{" "}
      <input
        value={name}
        pattern="[a-z0-9-]{1,40}"
        placeholder="matinee-revised"
        onChange={(e) => setName(e.target.value)}
      />
    </label>
  );
  const nameOk = /^[a-z0-9-]{1,40}$/.test(name);
  return (
    <>
      <h2>Score draft</h2>
      <p className="note">
        This is a private copy of score {base}. The original is never altered.
      </p>
      <div className="row">
        <button onClick={() => load(score, head.scoreId)}>
          Reset to the show's score
        </button>
        {draft.cues[0]?.tick > 1 && (
          <button
            onClick={() =>
              change({
                ...draft,
                cues: draft.cues.map((c, i) =>
                  i ? c : { ...c, tick: c.tick - 1 },
                ),
              })
            }
          >
            Move first cue one beat earlier
          </button>
        )}
        <button onClick={() => study("assess")} className="primary">
          Check feasibility
        </button>
        <button onClick={() => study("concession")}>
          Find smallest concession
        </button>
      </div>
      <Result r={results.assess}>
        {(d) => (
          <div data-testid="assess">
            <p>
              <b>
                {d.guaranteed
                  ? "Guaranteed performance exists"
                  : "No performance can be guaranteed"}
              </b>
            </p>
            <dl>
              <dt>Without interruption</dt>
              <dd>
                {d.uninterrupted
                  ? "possible at " + pair(d.uninterrupted)
                  : "impossible"}
              </dd>
              <dt>With every permitted stall</dt>
              <dd>
                {d.guaranteed
                  ? `guaranteed ${pair(d.guaranteed)}, first target ${d.target.join(", ")}`
                  : "impossible"}
              </dd>
              <dt>Work</dt>
              <dd>
                {d.measure.states} states, {d.measure.elapsedMs} ms, peak{" "}
                {d.measure.peakRssMb} MB
              </dd>
              <dt>Identity</dt>
              <dd>
                score {d.scoreId}, model {d.modelVersion}
              </dd>
            </dl>
            <ul>
              {d.cues.map((c) => (
                <li key={c.tick}>
                  Beat {c.tick}: {c.sets} occupied{" "}
                  {c.sets === 1 ? "set" : "sets"}, {c.assignments} label
                  assignments{c.sets ? "" : " (unattainable image)"}
                </li>
              ))}
            </ul>
            {!d.guaranteed && (
              <button
                onClick={() =>
                  dispatch(
                    ask({
                      as: "proof",
                      path: "api/lab/certificate",
                      body: { score: draft },
                    }),
                  )
                }
              >
                Show the council why
              </button>
            )}
            <Result r={results.proof}>
              {(c) => (
                <p>
                  The refutation covers {Object.keys(c.refutations).length}{" "}
                  losing{" "}
                  {Object.keys(c.refutations).length === 1 ? "state" : "states"}
                  . At the opening, {c.refutations[c.root].moves?.length ?? 0}{" "}
                  possible instructions all fail:{" "}
                  {Object.entries(
                    (c.refutations[c.root].moves ?? []).reduce((a, m) => {
                      const k = m.violation ?? "leads to a losing state";
                      a[k] = (a[k] || 0) + 1;
                      return a;
                    }, {}),
                  )
                    .map(([k, n]) => `${n} by ${k}`)
                    .join(", ") || c.refutations[c.root].terminal}
                  .{" "}
                  <a
                    download="refutation.json"
                    href={
                      "data:application/json," +
                      encodeURIComponent(JSON.stringify(c))
                    }
                  >
                    Download proof
                  </a>
                </p>
              )}
            </Result>
          </div>
        )}
      </Result>
      <Result r={results.concession}>
        {(d) =>
          !d.possible ? (
            <p>{d.reason}.</p>
          ) : !d.size ? (
            <p data-testid="concession">No change is needed.</p>
          ) : (
            <section data-testid="concession">
              <h2>
                Smallest concession: {d.size} {d.size === 1 ? "edit" : "edits"}
              </h2>
              <ol>
                {d.edits.map((e) => (
                  <li key={[e.beat, e.screen, e.pixel].join()}>
                    Beat {e.beat}, {SCREENS[e.screen].name} audience, pixel{" "}
                    {e.pixel} turns{" "}
                    {draft.cues
                      .find((c) => c.tick === e.beat)
                      .masks[e.screen].includes(e.pixel)
                      ? "light"
                      : "dark"}
                  </li>
                ))}
              </ol>
              {draft.cues
                .filter((c) => d.edits.some((e) => e.beat === c.tick))
                .map((c) => (
                  <div key={c.tick} className="split">
                    <div>
                      <h3>Submitted, beat {c.tick}</h3>
                      <CueScreens cue={c} />
                    </div>
                    <div>
                      <h3>Proposed, beat {c.tick}</h3>
                      <CueScreens
                        cue={revised.cues.find((x) => x.tick === c.tick)}
                        edits={d.edits}
                      />
                    </div>
                  </div>
                ))}
              {role === "director" ? (
                <div className="row">
                  {nameField}
                  <button
                    className="primary"
                    disabled={!nameOk}
                    onClick={() =>
                      made("accept", "api/proposals/accept", {
                        base: draft,
                        edits: d.edits,
                        show: name,
                        ...(head.opened ? { parentShow: id } : {}),
                      })
                    }
                  >
                    Accept and create linked show
                  </button>
                </div>
              ) : (
                <p>Only the director can accept a proposal.</p>
              )}
            </section>
          )
        }
      </Result>
      <Result r={results.accept}>{() => null}</Result>
      <h2>Cues</h2>
      {draft.cues.map((c, i) => (
        <section key={i}>
          <h3>Beat {c.tick}</h3>
          <CueScreens
            cue={c}
            onToggle={(k, p) =>
              change({
                ...draft,
                cues: draft.cues.map((x, j) =>
                  j === i
                    ? {
                        ...x,
                        masks: x.masks.map((m, n) =>
                          n === k ? toggle(m, p) : m,
                        ),
                      }
                    : x,
                ),
              })
            }
          />
        </section>
      ))}
      <h2>Full score</h2>
      <label htmlFor="json">Score JSON</label>
      <textarea
        id="json"
        rows={10}
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
      />
      {bad && (
        <p role="alert" className="note bad">
          {bad}
        </p>
      )}
      <div className="row">
        <button onClick={parse}>Apply JSON</button>
        <button onClick={() => study("validate")}>Validate</button>
        {role === "director" && (
          <>
            {nameField}
            <button
              disabled={!nameOk}
              onClick={() =>
                made("create", "api/shows", { id: name, score: draft })
              }
            >
              Create show from draft
            </button>
          </>
        )}
      </div>
      <Result r={results.validate}>
        {(d) =>
          d.valid ? (
            <p>The score is well formed.</p>
          ) : (
            <ul role="alert">
              {d.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )
        }
      </Result>
      <Result r={results.create}>{() => null}</Result>
    </>
  );
}
