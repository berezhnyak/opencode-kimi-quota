"use strict";
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const RPC_ID = "kimi-quota";
const RPC_METHOD = "get";
const ANCHOR_KEY = "kimi-quota-ring-anchor";
const POPOVER_ID = "kimi-quota-details";
const ANCHOR_SIZE = 24;
const RING_SIZE = 18;
const POPOVER_WIDTH = 280;
const POPOVER_GAP = 6;
const POLL_SECONDS = 60;

function severity(remaining) {
  if (remaining <= 15) return "critical";
  if (remaining <= 40) return "warning";
  return "healthy";
}

function colorForSeverity(sev) {
  if (sev === "critical") return "status-danger";
  if (sev === "warning") return "status-warning";
  if (sev === "healthy") return "status-success";
  return "icon-weaker";
}

function textColor(remaining) {
  return colorForSeverity(severity(remaining));
}

function formatPercent(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n > 0 && n < 1) return "<1%";
  return Math.round(n) + "%";
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatLocalTime(ts) {
  const d = new Date(ts);
  const pad = (x) => String(x).padStart(2, "0");
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}

function formatLocalDateTime(ts) {
  const d = new Date(ts);
  return MONTH_SHORT[d.getMonth()] + " " + d.getDate() + ", " + formatLocalTime(ts);
}

function formatReset(win, nowMs) {
  if (!win || !win.resetsAt) return "";
  const ts = Date.parse(win.resetsAt);
  if (!Number.isFinite(ts)) return "";
  const sec = Math.max(0, Math.ceil((ts - nowMs) / 1000));
  const timeStr = win.resetsAtLocal || formatLocalTime(ts);
  const dateTimeStr = win.resetsLocalDateTime || formatLocalDateTime(ts);
  if (sec === 0) return "Resets now (" + timeStr + ")";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.max(1, Math.ceil((sec % 3600) / 60));
  if (d > 0) return "Resets in " + d + "d " + h + "h (" + dateTimeStr + ")";
  if (h > 0) return "Resets in " + h + "h " + m + "m (at " + timeStr + ")";
  return "Resets in " + m + "m (at " + timeStr + ")";
}

function formatClock(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const d = new Date(ts);
  const pad = (x) => String(x).padStart(2, "0");
  return formatLocalTime(ts) + ":" + pad(d.getSeconds());
}

function row(children, extra) {
  return ui.row(Object.assign({ align: "center", justify: "between", gap: 8 }, extra || {}), children);
}

function progressBar(remaining) {
  const rem = Math.min(100, Math.max(0, Number(remaining) || 0));
  return ui.box({ w: "full", h: 6, radius: 999, fill: "surface-3", clip: 999 }, [
    ui.box({ h: 6, radius: 999, w: rem + "%", fill: colorForSeverity(severity(rem)) }),
  ]);
}

function windowRow(label, win, nowMs) {
  if (!win) return null;
  return ui.col({ gap: 4 }, [
    row([
      ui.text(label, { size: 12, color: "text-base", weight: "medium" }),
      ui.text(formatPercent(win.remainingPercent) + " left", {
        size: 12,
        color: textColor(win.remainingPercent),
        weight: "medium",
        tabular: true,
      }),
    ]),
    progressBar(win.remainingPercent),
    ui.row({ align: "center", justify: "between", gap: 8 }, [
      formatReset(win, nowMs)
        ? ui.text(formatReset(win, nowMs), { size: 11, color: "text-weak" })
        : ui.spacer(),
    ]),
  ]);
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Popover = ctx.GetService("Popover");
  const changed = ctx.CreateSignal();
  const scheduler = typeof task !== "undefined" ? task : null;

  let state = { loading: true, data: null, error: null };
  let disposed = false;
  let inFlight = false;
  let pollHandle = null;
  let closeHandle = null;
  let pinned = false;

  function cancelHandle(h) {
    if (h && typeof h.cancel === "function") {
      try { h.cancel(); } catch { /* ignore */ }
    }
  }

  function cancelClose() {
    cancelHandle(closeHandle);
    closeHandle = null;
  }

  function isPopoverOpen() {
    try {
      return Boolean(Popover && typeof Popover.IsOpen === "function" && Popover.IsOpen(POPOVER_ID));
    } catch {
      return false;
    }
  }

  function openPopover() {
    if (!Popover || typeof Popover.Open !== "function") return;
    try {
      if (isPopoverOpen()) return;
      Popover.Open({
        id: POPOVER_ID,
        anchorKey: ANCHOR_KEY,
        triggerKey: ANCHOR_KEY,
        side: "bottom",
        align: "end",
        gap: POPOVER_GAP,
        data: {},
      });
      refresh(false);
    } catch { /* ignore */ }
  }

  function closePopoverNow() {
    cancelClose();
    pinned = false;
    try {
      if (Popover && typeof Popover.Close === "function") Popover.Close();
    } catch { /* ignore */ }
  }

  function scheduleClose() {
    cancelClose();
    if (!scheduler || typeof scheduler.delay !== "function") return;
    closeHandle = scheduler.delay(0.3, () => {
      closeHandle = null;
      if (!disposed) closePopoverNow();
    });
  }

  function handleRingHover(event) {
    if (disposed || !event || event.kind !== "hover") return;
    if (event.entered) {
      cancelClose();
      openPopover();
    }
    // While popover is open, host scrim covers ring -> rely on popover card hover tracking.
  }

  function handleRingPress() {
    if (disposed) return;
    if (isPopoverOpen() || pinned) {
      closePopoverNow();
    } else {
      cancelClose();
      pinned = true;
      openPopover();
    }
  }

  function handlePopoverHover(event) {
    if (disposed || !event || event.kind !== "hover") return;
    if (event.entered) cancelClose();
    else scheduleClose();
  }

  function handleKey(event) {
    if (event && (event.key === "Escape" || event.key === "Esc")) closePopoverNow();
  }

  function schedulePoll() {
    cancelHandle(pollHandle);
    pollHandle = null;
    if (disposed || !scheduler || typeof scheduler.delay !== "function") return;
    pollHandle = scheduler.delay(POLL_SECONDS, () => {
      pollHandle = null;
      refresh(false);
    });
  }

  function refresh(force) {
    if (disposed || inFlight) return;
    inFlight = true;
    if (!state.data) {
      state = Object.assign({}, state, { loading: true });
      changed.Fire();
    }
    const runner = async () => {
      try {
        const res = await Server.RpcAsync(RPC_ID, RPC_METHOD, { refresh: Boolean(force) });
        if (!res || res.ok !== true) {
          return { __error: res ? (res.error || res.text || "HTTP " + String(res.status || 0)) : "no response" };
        }
        let payload = res.json && typeof res.json === "object" && res.json.output !== undefined
          ? res.json.output
          : res.json;
        if (typeof payload === "string") {
          try { payload = JSON.parse(payload); } catch { payload = null; }
        }
        return payload && typeof payload === "object" ? payload : { __error: "unexpected response format" };
      } catch (err) {
        return { __error: err && err.message ? String(err.message) : String(err) };
      }
    };
    const done = (data) => {
      inFlight = false;
      if (disposed) return;
      if (data && data.__error) {
        state = { loading: false, data: state.data, error: String(data.__error).slice(0, 160) };
      } else if (data && typeof data === "object") {
        state = { loading: false, data, error: data.ok === false ? (data.error || "Kimi API error") : null };
      }
      changed.Fire();
      schedulePoll();
    };
    if (scheduler && typeof scheduler.spawn === "function") {
      scheduler.spawn(async () => { done(await runner()); });
    } else {
      runner().then(done, () => done(null));
    }
  }

  function renderCard(view) {
    const nowMs = Date.now();
    const children = renderPopoverBodyWithView(view, nowMs);
    const bridge = ui.box({
      key: "kimi-quota-hover-bridge",
      pin: { top: -(ANCHOR_SIZE + POPOVER_GAP), right: 0 },
      w: ANCHOR_SIZE,
      h: ANCHOR_SIZE + POPOVER_GAP,
      onHover: view.Handler((event) => handlePopoverHover(event)),
    });
    return ui.col({
      pad: 12,
      gap: 10,
      w: POPOVER_WIDTH,
      fill: "surface-1",
      border: "border-weak",
      borderWidth: 1,
      radius: 8,
      shadow: "floating",
      onHover: view.Handler((event) => handlePopoverHover(event)),
    }, children.concat([bridge]));
  }

  function renderPopoverBodyWithView(view, nowMs) {
    const body = renderPopoverBodyBase(nowMs);
    body.push(row([
      ui.text(state.data ? "Updated " + (state.data.fetchedAtLocal || formatClock(state.data.fetchedAt)) : "", {
        size: 11,
        color: "text-weak",
      }),
      ui.button({
        text: state.loading ? "…" : "Refresh",
        size: "small",
        disabled: state.loading,
        onPress: view.Handler(() => refresh(true)),
      }),
    ], { justify: "end", gap: 8 }));
    return body;
  }

  function renderPopoverBodyBase(nowMs) {
    const data = state.data;
    const body = [];
    if (data && data.plan) {
      body.push(ui.row({ align: "center", gap: 6 }, [
        ui.text(String(data.plan), { size: 13, weight: "semibold", color: "text-base" }),
        data.region ? ui.text(String(data.region), { size: 11, color: "text-weak" }) : null,
      ].filter(Boolean)));
    }
    if (state.loading && !data) {
      body.push(ui.text("Loading quota…", { size: 12, color: "text-weak" }));
    }
    if (data) {
      for (const r of [
        windowRow("5h", data.fiveHour, nowMs),
        windowRow("Weekly", data.week, nowMs),
        windowRow("Monthly", data.month, nowMs),
      ]) {
        if (r) body.push(r);
      }
      if (data.extra) {
        body.push(row([
          ui.text("Extra Usage", { size: 12, color: "text-base" }),
          ui.text(String(data.extra.balance), { size: 12, color: "text-base", weight: "medium" }),
        ]));
      }
    }
    const errMsg = state.error || (data && data.stale ? data.error : null);
    if (errMsg) {
      body.push(ui.text(String(errMsg), { size: 11, color: "status-warning", wrap: true }));
    }
    return body;
  }

  ctx.AddPopover({
    id: POPOVER_ID,
    title: "Kimi For Coding",
    width: POPOVER_WIDTH,
    render: (view) => {
      const ver = JSON.stringify([
        state.loading,
        state.error,
        state.data && state.data.fetchedAt,
        state.data && state.data.fiveHour && state.data.fiveHour.remainingPercent,
        state.data && state.data.month && state.data.month.remainingPercent,
      ]);
      return view.Memo("kimi-quota-popover-memo", ver, () => renderCard(view));
    },
  });

  ctx.AddSlot({
    id: "header",
    at: "session.header",
    order: 8,
    render: (view) => {
      const data = state.data;
      const five = data && data.fiveHour ? data.fiveHour : null;
      const worstRem = five
        ? Math.min(
            five.remainingPercent,
            data.month ? data.month.remainingPercent : 100
          )
        : null;
      const color = worstRem !== null ? colorForSeverity(severity(worstRem)) : "icon-weaker";
      const pct = worstRem !== null ? worstRem : 0;

      return view.Memo("kimi-quota-ring-memo", JSON.stringify([pct, color, state.loading, Boolean(data && data.stale)]), () =>
        ui.row({ align: "center", gap: 2, role: "group", label: "Kimi For Coding" }, [
          ui.frame(
            {
              key: ANCHOR_KEY,
              w: ANCHOR_SIZE,
              h: ANCHOR_SIZE,
              radius: 999,
              focusable: true,
              role: "button",
              label: worstRem !== null
                ? "Kimi For Coding — " + formatPercent(worstRem) + " left"
                : "Kimi For Coding — loading",
              hover: "surface-hover",
              press: "surface-press",
              align: "center",
              justify: "center",
              onHover: view.Handler((event) => handleRingHover(event)),
              onPress: view.Handler(() => handleRingPress()),
              keys: ["Enter", "Escape"],
              onKey: view.Handler((event) => handleKey(event)),
            },
            [
              ui.progressCircle({
                key: ANCHOR_KEY + "-ring",
                percentage: pct,
                appearance: "indicator",
                size: RING_SIZE,
                strokeWidth: 2,
                track: "surface-4",
                overlay: "surface-press",
                progress: color,
                pin: { left: 3, top: 3 },
                opacity: data && data.stale ? 0.65 : 1,
              }),
              ui.text("K", {
                key: ANCHOR_KEY + "-k",
                size: 9,
                weight: "semibold",
                color: "text-chrome",
                pin: { left: 8, top: 6 },
              }),
            ]
          ),
        ])
      );
    },
  });

  if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
    ctx.Disposing.Connect(() => {
      disposed = true;
      cancelHandle(pollHandle);
      cancelClose();
    });
  }

  refresh(false);
});

