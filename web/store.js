import {
  configureStore,
  createAsyncThunk,
  createSlice,
} from "@reduxjs/toolkit";

const saved = () => {
  try {
    return JSON.parse(sessionStorage.getItem("parallax")) || null;
  } catch {
    return null;
  }
};
const session = createSlice({
  name: "session",
  initialState: { user: saved(), expired: false },
  reducers: {
    signedIn: (s, a) => {
      s.user = a.payload;
      s.expired = false;
    },
    signedOut: (s, a) => {
      s.user = null;
      s.expired = !!a.payload;
    },
  },
});
const net = createSlice({
  name: "net",
  // notice: pending | accepted | refused, always with readable text
  initialState: { online: true, notice: null, node: null },
  reducers: {
    reached: (s, a) => {
      s.online = true;
      s.node = a.payload;
    },
    lost: (s) => {
      s.online = false;
    },
    notify: (s, a) => {
      s.notice = a.payload;
    },
  },
});
export const { signedIn, signedOut } = session.actions;
export const { notify } = net.actions;

/** Every request passes here, so offline and expiry are handled once. */
export async function call({ dispatch, getState }, path, body) {
  let res;
  try {
    res = await fetch("/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + (getState().session.user?.token ?? ""),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(130000),
    });
  } catch {
    dispatch(net.actions.lost());
    throw Object.assign(new Error("The tower cannot be reached"), {
      offline: true,
    });
  }
  const data = await res.json().catch(() => ({}));
  if (
    res.status === 502 ||
    res.status === 504 ||
    data.code === "database_unavailable"
  )
    dispatch(net.actions.lost());
  else dispatch(net.actions.reached(res.headers.get("X-Node")));
  if (res.status === 401 && path !== "login") {
    sessionStorage.removeItem("parallax");
    dispatch(signedOut(true));
  }
  if (!res.ok)
    throw Object.assign(new Error(data.message || "HTTP " + res.status), {
      details: data.details,
      requestId: data.requestId,
      status: res.status,
    });
  return data;
}
const thunk = (type, fn) =>
  createAsyncThunk(type, async (arg, api) => {
    try {
      return await fn(arg, api);
    } catch (e) {
      return api.rejectWithValue({
        message: e.message,
        details: e.details,
        requestId: e.requestId,
        offline: !!e.offline,
        status: e.status,
      });
    }
  });

export const signIn = thunk("session/signIn", async (form, api) => {
  const user = await call(api, "login", form);
  sessionStorage.setItem("parallax", JSON.stringify(user));
  api.dispatch(signedIn(user));
});
export const signOut = thunk("session/signOut", async (_, api) => {
  await call(api, "logout", {}).catch(() => null);
  sessionStorage.removeItem("parallax");
  api.dispatch(signedOut(false));
});
const query = (at) => (at === null ? "" : "?at=" + at);
export const refresh = thunk("show/refresh", async ({ id, at }, api) => {
  const head = await call(api, "api/show/" + id);
  const old = api.getState().show;
  const fresh =
    old.id !== id || old.head?.version !== head.version || !old.score;
  const [view, events, score] = await Promise.all([
    at === null || at === head.version
      ? head
      : call(api, "api/show/" + id + query(at)),
    fresh ? call(api, `api/show/${id}/events`) : old.events,
    fresh ? call(api, "api/score?show=" + id) : old.score,
  ]);
  return { id, at, head, view, events, score };
});
export const command = thunk("show/command", async ({ id, body }, api) => {
  const { dispatch } = api;
  dispatch(notify({ kind: "pending", text: `Sending ${body.action}…` }));
  const send = () => call(api, "api/show/" + id, body);
  let r;
  try {
    // The key is stable, so retrying a lost reply can never act twice.
    r = await send().catch(async (e) => {
      if (!e.offline) throw e;
      await new Promise((f) => setTimeout(f, 800));
      return send();
    });
  } catch (e) {
    dispatch(
      notify({ kind: "refused", text: e.message, requestId: e.requestId }),
    );
    await dispatch(refresh({ id, at: null }));
    throw e;
  }
  dispatch(
    notify({
      kind: "accepted",
      text: `Version ${r.version}: ${body.action} accepted`,
    }),
  );
  await dispatch(refresh({ id, at: null }));
  return r;
});
export const ask = thunk("lab/ask", ({ path, body }, api) =>
  call(api, path, body),
);

const show = createSlice({
  name: "show",
  initialState: {
    id: null,
    at: null,
    head: null,
    view: null,
    events: [],
    score: null,
    busy: false,
    error: null,
  },
  reducers: {
    leave: () => show.getInitialState(),
  },
  extraReducers: (b) =>
    b
      .addCase(refresh.pending, (s, a) => {
        // A late reply for another address must never replace this one.
        s.want = a.meta.requestId;
        if (s.id !== a.meta.arg.id)
          Object.assign(s, {
            ...show.getInitialState(),
            want: a.meta.requestId,
          });
      })
      .addCase(refresh.fulfilled, (s, a) => {
        if (s.want === a.meta.requestId)
          Object.assign(s, a.payload, { error: null });
      })
      .addCase(refresh.rejected, (s, a) => {
        if (s.want === a.meta.requestId)
          s.error = a.payload?.message ?? "Request failed";
      })
      .addCase(command.pending, (s) => {
        s.busy = true;
      })
      .addCase(command.fulfilled, (s) => {
        s.busy = false;
      })
      .addCase(command.rejected, (s) => {
        s.busy = false;
      }),
});
/** Results keyed by purpose: plan, preview, assess, concession, compare, report. */
const lab = createSlice({
  name: "lab",
  initialState: { draft: null, base: null, results: {} },
  reducers: {
    draft: (s, a) => {
      Object.assign(s, a.payload);
      s.results = {};
    },
    forget: (s, a) => {
      for (const k of a.payload) delete s.results[k];
    },
  },
  extraReducers: (b) =>
    b
      .addCase(ask.pending, (s, a) => {
        s.results[a.meta.arg.as] = { status: "loading", id: a.meta.requestId };
      })
      .addCase(ask.fulfilled, (s, a) => {
        const k = a.meta.arg.as;
        if (s.results[k]?.id === a.meta.requestId)
          s.results[k] = { status: "ready", data: a.payload };
      })
      .addCase(ask.rejected, (s, a) => {
        const k = a.meta.arg.as;
        if (s.results[k]?.id === a.meta.requestId)
          s.results[k] = { status: "failed", error: a.payload };
      }),
});
export const { draft, forget } = lab.actions;
export const store = configureStore({
  reducer: {
    session: session.reducer,
    net: net.reducer,
    show: show.reducer,
    lab: lab.reducer,
  },
  middleware: (d) => d({ serializableCheck: false, immutableCheck: false }),
});
