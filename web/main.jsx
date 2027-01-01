import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useDispatch, useSelector } from "react-redux";
import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import "./style.css";
import { notify, refresh, signIn, signOut, signedOut, store } from "./store";
import Stage from "./views/Stage";
import Policy from "./views/Policy";
import Editor from "./views/Editor";
import Journal from "./views/Journal";
import Caretaker from "./views/Caretaker";

function SignIn() {
  const dispatch = useDispatch();
  const expired = useSelector((s) => s.session.expired);
  const [form, set] = useState({ name: "director", password: "" });
  const [shown, show] = useState(false);
  const [state, setState] = useState({});
  return (
    <main className="login">
      <p className="brand">Parallax</p>
      <h1>Sign in to a desk</h1>
      {expired && (
        <p role="alert" className="note bad">
          Your session has ended. Sign in to return to the same show.
        </p>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setState({ busy: true });
          const r = await dispatch(signIn(form));
          if (r.error) setState({ error: r.payload.message });
        }}
      >
        <label>
          Desk
          <select
            value={form.name}
            onChange={(e) => set({ ...form, name: e.target.value })}
          >
            {["director", "operator", "critic"].map((x) => (
              <option key={x} value={x}>
                {x[0].toUpperCase() + x.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Password
          <input
            type={shown ? "text" : "password"}
            autoComplete="current-password"
            required
            minLength={8}
            value={form.password}
            onChange={(e) => set({ ...form, password: e.target.value })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={shown}
            onChange={(e) => show(e.target.checked)}
          />
          Show password
        </label>
        <button className="primary" disabled={state.busy}>
          {state.busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      {state.error && (
        <p role="alert" className="note bad">
          {state.error}
        </p>
      )}
    </main>
  );
}
function Console() {
  const { id, page } = useParams();
  const [params, setParams] = useSearchParams();
  const raw = params.get("at");
  const at = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  const dispatch = useDispatch(),
    navigate = useNavigate();
  const user = useSelector((s) => s.session.user);
  const { online, notice, node } = useSelector((s) => s.net);
  const show = useSelector((s) => s.show);
  const [other, setOther] = useState(id);
  const valid = /^[a-z0-9-]{1,40}$/.test(id);
  const goTo = useCallback(
    (v) => setParams(v === null ? {} : { at: String(v) }, { replace: true }),
    [setParams],
  );
  useEffect(() => {
    if (!valid) return;
    const pull = () => dispatch(refresh({ id, at }));
    pull();
    const t = setInterval(pull, 1500);
    window.addEventListener("online", pull);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", pull);
    };
  }, [id, at, valid]);
  useEffect(() => {
    setOther(id);
    dispatch(notify(null));
  }, [id]);
  useEffect(() => {
    const left = Date.parse(user.expiresAt) - Date.now();
    const t = setTimeout(
      () => {
        sessionStorage.removeItem("parallax");
        dispatch(signedOut(true));
      },
      Math.max(0, left),
    );
    return () => clearTimeout(t);
  }, [user.expiresAt]);
  const ready = show.id === id && show.view && show.at === at;
  const tab = (to, label) => (
    <NavLink to={`/show/${id}/${to}${at === null ? "" : "?at=" + at}`}>
      {label}
    </NavLink>
  );
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top noprint">
        <span className="brand">Parallax</span>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(`/show/${other}/stage`);
          }}
        >
          <label>
            Show{" "}
            <input
              value={other}
              required
              pattern="[a-z0-9\-]{1,40}"
              onChange={(e) => setOther(e.target.value)}
            />
          </label>
          <button>Go</button>
        </form>
        <nav aria-label="Views">
          {tab("stage", "Stage")}
          {tab("score", "Score editor")}
          {tab("policy", "Policy")}
          {tab("journal", "Journal")}
          {tab("caretaker", "Caretaker's studio")}
        </nav>
        <span className="who">
          {user.role}{" "}
          <button onClick={() => dispatch(signOut())}>Sign out</button>
        </span>
      </header>
      <main id="main">
        {!online && (
          <p role="alert" className="note bad" data-testid="offline">
            Offline: the tower cannot be reached. The last confirmed view is
            shown and will update when the connection returns.
          </p>
        )}
        {notice && (
          <p
            role="status"
            data-testid="notice"
            className={"note " + notice.kind}
          >
            {
              { pending: "Pending", accepted: "Accepted", refused: "Refused" }[
                notice.kind
              ]
            }
            : {notice.text}
            {notice.requestId && (
              <small> Request {notice.requestId}</small>
            )}{" "}
            <button onClick={() => dispatch(notify(null))}>Dismiss</button>
          </p>
        )}
        {!valid ? (
          <p role="alert">
            Show names use 1 to 40 lowercase letters, digits or hyphens.
          </p>
        ) : !ready ? (
          show.error ? (
            <p role="alert" className="note bad">
              {show.error}{" "}
              {at !== null && (
                <button onClick={() => goTo(null)}>Go to live</button>
              )}
            </p>
          ) : (
            <p role="status">Opening the stage…</p>
          )
        ) : (
          <>
            <h1>{show.view.title}</h1>
            <p className="sub">
              Show {id}
              {show.head.parent && (
                <>
                  , revised from{" "}
                  <a href={`/show/${show.head.parent}/stage`}>
                    {show.head.parent}
                  </a>
                </>
              )}
              . Served by {node}.
            </p>
            {page === "stage" && <Stage id={id} at={at} goTo={goTo} />}
            {page === "score" && (
              <Editor id={id} openShow={(n) => navigate(`/show/${n}/stage`)} />
            )}
            {page === "policy" && <Policy id={id} />}
            {page === "journal" && <Journal id={id} at={at} goTo={goTo} />}
            {page === "caretaker" && <Caretaker />}
          </>
        )}
      </main>
    </>
  );
}
const App = () =>
  useSelector((s) => s.session.user) ? (
    <Routes>
      <Route path="/show/:id/:page" element={<Console />} />
      <Route path="*" element={<Navigate to="/show/night/stage" replace />} />
    </Routes>
  ) : (
    <SignIn />
  );
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </Provider>,
);
