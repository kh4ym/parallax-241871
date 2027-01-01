import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useSelector, useDispatch } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";
const desk = createSlice({
  name: "stage",
  initialState: { show: null, events: [], score: null },
  reducers: { load: (s, a) => ({ ...s, ...a.payload }) },
});
const store = configureStore({ reducer: desk.reducer });
const letters = ["A", "B", "C", "D"];
function Grid({
  name,
  pixels,
  width = 3,
  height = 2,
  ghost = [],
  offset = 0,
  cells,
}) {
  return (
    <article>
      <h3>{name}</h3>
      <div
        className="pixels"
        style={{ gridTemplateColumns: "repeat(" + width + ",1fr)" }}
      >
        {Array.from({ length: width * height }, (_, i) => {
          const p = i + offset,
            hit = pixels.includes(p);
          return (
            <span
              key={i}
              className={
                (hit ? "occupied " : "") + (ghost.includes(p) ? "guide" : "")
              }
              title={"Pixel " + p}
            >
              {hit && cells ? letters[cells.indexOf(p)] : p}
            </span>
          );
        })}
      </div>
    </article>
  );
}
function Studio() {
  const dispatch = useDispatch(),
    { show: s, events, score } = useSelector((x) => x);
  const [role, R] = useState("director"),
    [pass, P] = useState(""),
    [id, I] = useState("night"),
    [token, T] = useState(""),
    [error, E] = useState(""),
    [at, A] = useState(""),
    [target, D] = useState(""),
    [preview, V] = useState(null),
    [plan, F] = useState(null),
    [busy, B] = useState(false);
  const path = "api/show/" + id,
    query = at === "" ? "" : "?at=" + at;
  async function api(url, body) {
    const res = await fetch("/" + url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw Error(data.message || res.status);
    return data;
  }
  async function run(fn) {
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  async function refresh() {
    const [show, events, score] = await Promise.all([
      api(path + query),
      api(path + "/events"),
      api("api/score"),
    ]);
    dispatch(desk.actions.load({ show, events, score }));
  }
  useEffect(() => {
    if (!token) return;
    run(refresh);
    const t = setInterval(() => refresh().catch((e) => E(e.message)), 5000);
    return () => clearInterval(t);
  }, [token, at]);
  const move = () => target.trim().split(/[ ,]+/).map(Number);
  const commit = (action, extra = {}) =>
    run(async () => {
      await api(path, {
        action,
        key: crypto.randomUUID(),
        version: s.version,
        ...extra,
      });
      V(null);
      F(null);
      await refresh();
    });
  if (!token)
    return (
      <main className="login">
        <div className="brand">PARALLAX / 04</div>
        <h1>Shadow studio</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              T((await api("login", { name: role, password: pass })).token);
              P("");
            });
          }}
        >
          <label>
            Desk
            <select value={role} onChange={(e) => R(e.target.value)}>
              {["director", "operator", "critic"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Access phrase
            <input
              type="password"
              value={pass}
              onChange={(e) => P(e.target.value)}
              required
            />
          </label>
          <label>
            Show
            <input
              required
              pattern="[a-z0-9-]{1,40}"
              value={id}
              onChange={(e) => I(e.target.value)}
            />
          </label>
          <button>Enter studio</button>
        </form>
        <p role="alert">{error}</p>
      </main>
    );
  if (!s) return <main>{error || "Opening stage…"}</main>;
  return (
    <main>
      <header>
        <b className="brand">PARALLAX / {id}</b>
        <span>
          {role} <button onClick={() => location.reload()}>Exit</button>
        </span>
      </header>
      <h1>{score.title}</h1>
      <div className="rail">
        <strong>
          {s.phase} · v{s.version}
        </strong>
        <span>
          Beat {s.tick} / {score.haze.length}
        </span>
        <span>Energy {s.energy}</span>
        <span>Loss {s.loss}</span>
        <span>Stall {s.fault ? "used" : "available"}</span>
      </div>
      <p role="alert">{error}</p>
      <div className="views">
        {s.masks.map((m, i) => (
          <Grid
            key={i}
            name={["East", "West", "Roof", "Fourth wall"][i]}
            pixels={m}
            width={i === 3 ? 5 : 3}
            height={i === 2 ? 3 : 2}
            ghost={i === 3 ? score.seal : s.next?.masks[i]}
          />
        ))}
      </div>
      <p>
        Filled cells cast shadows. Outlines mark{" "}
        {s.next ? "cue " + s.next.tick + " and " : ""}the seal on the fourth
        wall.
      </p>
      <div className="views">
        {[0, 1].map((z) => (
          <Grid
            key={z}
            name={"Level " + z}
            pixels={s.cells}
            cells={s.cells}
            height={3}
            offset={9 * z}
            ghost={score.blocked}
          />
        ))}
        <article>
          <h3>Stage coordinates</h3>
          {s.cells.map((p, i) => (
            <p key={i}>
              {letters[i]} · cell {p} ({p % 3}, {Math.floor(p / 3) % 3},{" "}
              {Math.floor(p / 9)})
            </p>
          ))}
          <small>Outlined cells on these levels are blocked.</small>
        </article>
      </div>
      <section>
        <h2>Control desk</h2>
        <label>
          Version
          <select
            value={at}
            onChange={(e) => {
              A(e.target.value);
              F(null);
              V(null);
            }}
          >
            <option value="">Live</option>
            {[0, ...events.map((e) => e.version)].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {at !== "" && <p>Historical frame</p>}
        <fieldset disabled={busy || at !== ""}>
          {role === "director" && s.phase === "Dark" && (
            <button onClick={() => commit("open")}>Open show</button>
          )}
          {s.phase === "Live" && s.tick < score.haze.length && (
            <>
              <label>
                Target cells in label order
                <input
                  placeholder={s.cells.join(", ")}
                  value={target}
                  onChange={(e) => D(e.target.value)}
                />
              </label>
              <button
                onClick={() =>
                  run(async () =>
                    V(await api(path + "/check", { target: move() })),
                  )
                }
              >
                Preview
              </button>
              {role === "director" && (
                <button onClick={() => commit("queue", { target: move() })}>
                  Queue frame
                </button>
              )}
              <button
                onClick={() => run(async () => F(await api(path + "/plan")))}
              >
                Calculate route
              </button>
            </>
          )}
          {s.phase === "Pending" && (
            <>
              <p>Queued · {s.pending.join(", ")}</p>
              {role === "operator" &&
                [
                  -1,
                  ...s.pending
                    .map((p, i) => i)
                    .filter((i) => s.pending[i] !== s.cells[i] && !s.fault),
                ].map((i) => (
                  <button
                    key={i}
                    onClick={() => commit("record", { stall: i })}
                  >
                    {i < 0 ? "All moved" : "Stall " + letters[i]}
                  </button>
                ))}
            </>
          )}
          {role === "director" &&
            s.phase === "Live" &&
            s.tick === score.haze.length && (
              <button onClick={() => commit("submit")}>Submit</button>
            )}
          {role === "critic" && s.phase === "Review" && (
            <button onClick={() => commit("publish")}>Publish</button>
          )}
        </fieldset>
        {preview && (
          <p>
            {preview.frame
              ? "Cells " +
                preview.frame.cells.join(", ") +
                " · energy " +
                preview.frame.energy
              : "Unavailable"}
          </p>
        )}
        {plan && (
          <div>
            <p>{plan.states} states explored</p>
            {plan.plan?.path.map((a, i) => (
              <button key={i} onClick={() => D(a.join(","))}>
                {a.join(" · ")}
              </button>
            )) || "No route"}
          </div>
        )}
      </section>
      <section>
        <h2>Performance record</h2>
        <a
          download={id + ".json"}
          href={
            "data:application/json;charset=utf-8," +
            encodeURIComponent(JSON.stringify(events))
          }
        >
          Export journal
        </a>
        {events.map((e) => (
          <div className="entry" key={e.version}>
            <button onClick={() => A(String(e.version))}>v{e.version}</button>{" "}
            {e.actor} / {e.command.action} · {e.snapshot.cells.join(", ")}
          </div>
        ))}
      </section>
    </main>
  );
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <Studio />
  </Provider>,
);
