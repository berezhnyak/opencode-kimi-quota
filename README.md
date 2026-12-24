# opencode-kimi-quota

A compact [OpenCode Desktop](https://opencode.ai/) GUI plugin that shows your **Kimi For Coding** (Moonshot AI) subscription quota as a small ring indicator in the session header, with a popover showing 5-hour, monthly, optional weekly, and Extra Usage limits.

[Русская версия README](README.ru.md)

![Kimi Quota widget in OpenCode Desktop](docs/screenshot.png)

## Features

- **Tiny header ring** (`K`): a 24×24 indicator in `session.header` (next to OpenCode's context indicator), styled after `opencode-subs-usage`.
- **Color-coded remaining quota**:
  - 🟢 green — more than 40% left
  - 🟡 yellow — 15–40% left
  - 🔴 red — less than 15% left
  - Ring fill matches the remaining percentage (worst of 5-hour and monthly limits).
- **Hover or click popover**: hover the ring to preview; click to pin/unpin. `Esc` or clicking outside closes it. Shows:
  - `5h` and `Monthly` quotas, plus `Weekly` when the API returns a 7-day window;
  - `Extra Usage` wallet balance when available;
  - countdown to reset **and** local reset time (e.g. `Resets in 2h 48m (at 02:25)`), including date for long monthly windows;
  - local last-updated time (`Updated HH:MM:SS`) and a manual **Refresh** button.
- **Timezone-safe local time**: clock times are formatted on the server using the OS timezone and sent to the GUI as plain strings, so they stay local even inside a UTC-default JS sandbox.
- **Smart polling**: automatic refresh every 60s, a 25s server-side cache, and graceful fallback to stale data with a warning if the network/API fails.
- **Zero runtime dependencies** and all UI text in English.

## Requirements

- OpenCode V2 with **OpenCode Desktop** (GUI plugin contract `1.21` or newer; tested on OpenCode `2.6.x` / Desktop `2.6.6`).
- A **Kimi For Coding** subscription connected in OpenCode via `/connect`:
  - **Kimi For Coding (kimi.ai)** — provider id `kimi-code-plan-global` (global), or
  - **Kimi For Coding (kimi.com)** — provider id `kimi-code-plan-cn` (Mainland China).

## Installation

Install directly from GitHub into your global OpenCode config:

```bash
opencode plugin add github:berezhnyak/opencode-kimi-quota
```

Or pin to a specific release tag:

```bash
opencode plugin add github:berezhnyak/opencode-kimi-quota#v0.1.0
```

Then finish enabling it inside **OpenCode Desktop**:

1. Open **Settings → Extensions → Plugins** (select the app / local server).
2. Find **Kimi Quota** (`opencode-kimi-quota`) and click **Approve** if prompted for capabilities.
3. Click **Reload** (or switch sessions) so the session header redraws.

The small green/yellow/red `K` ring should appear next to the context counter in the session header.

### Why `server-write` capability?

The manifest declares `contract = "1.21"` and `capabilities = ["server-write"]`. On contract `1.21` hosts, `server-write` is the permission that allows the GUI half to call its own backend RPC (`Server.RpcAsync`); on `1.22+` it also implies `server-rpc`.

The server half uses this only to serve its own `kimi-quota.get` RPC method. It performs **only read-only outbound HTTPS GET requests** to the official Kimi API and never mutates anything in OpenCode.

## Privacy & Security

- Your Kimi credential is resolved **only on the server** via OpenCode's built-in integration API (`ctx.integration.connection`). It is never sent to the GUI, logged, or written to plugin files.
- Fallback credential sources (in order): `KIMI_API_KEY` environment variable, then `~/.local/share/opencode/auth.json` (for older credential storage layouts).
- Outbound requests go **only** to the Kimi Coding API base URL (`https://api.kimi.ai/coding/v1` for global, `https://api.kimi.com/coding/v1` for China, or `KIMI_CODE_BASE_URL` override):
  - `GET /usages` — quota windows and booster wallet;
  - `GET /me` — plan name and region.
- Only sanitized data (plan name, region, percentages, reset timestamps, local time strings, and Extra Usage balance) is returned to the renderer over RPC.

## Updating & Uninstalling

> **Note:** OpenCode pins a bare GitHub target (`github:...` without a tag/range) to the commit hash it installed, so it does not auto-update. To update to the latest commit, remove and re-add it (or install with `#<tag>`):

```bash
opencode plugin remove github:berezhnyak/opencode-kimi-quota
opencode plugin add github:berezhnyak/opencode-kimi-quota
```

After updating, open **Settings → Extensions → Plugins → Kimi Quota**, approve the changed file hash, and click **Reload**.

To uninstall completely:

```bash
opencode plugin remove github:berezhnyak/opencode-kimi-quota
```

## Configuration

Optional environment variables (read by the server half):

| Variable | Default | Purpose |
| --- | --- | --- |
| `KIMI_CODE_BASE_URL` | `https://api.kimi.ai/coding/v1` (or `...kimi.com...` for CN) | Overrides the Kimi API base URL |
| `KIMI_API_KEY` | resolved from OpenCode credentials | Fallback API key if `ctx.integration` has no Kimi credential |

## Development

Repository layout:

```text
package.json          # exports "." (server RPC) and "./gui-experimental" (plugin.toml)
src/server.js         # server plugin: credential lookup, Kimi API calls, caching, RPC
gui/plugin.toml       # GUI manifest (contract, capabilities)
gui/init.js           # window half: header ring, hover bridge, popover rendering, polling
docs/screenshot.png   # README screenshot
```

For local development without publishing:

1. Clone this repository to any folder, e.g. `~/opencode-kimi-quota`.
2. Add its absolute path to the `plugins` array in your global `~/.config/opencode/opencode.json`:
   ```jsonc
   {
     "plugins": ["C:/path/to/opencode-kimi-quota"]
   }
   ```
3. Reload the server (`opencode api post /api/location/reload` or a config touch) and press **Reload** for the plugin in **Settings → Extensions → Plugins**.

### How the data is parsed

Kimi's `/usages` response maps to windows as follows:
- `usages.limit_5h` → 5-hour quota;
- `usages.limit_7d` → weekly quota (not returned for every plan);
- `usages.limit_month_code` (falling back to `limit_month_total`) → monthly quota;
- `boosterWallet.balance` / `boosterWallet.monthlyUsed` → Extra Usage balance (fixed-point values divided by `1,000,000`, cents divided by 100);
- `GET /me` fields `user_level_name` and `region` → plan badge and region.

## Acknowledgments

- [opencode-subs-usage](https://github.com/javicordero/opencode-subs-usage) — inspiration and reference for the header progress ring, popover container styling, hover bridge, and server RPC + integration credential pattern.
- [opencode-kimi-meter](https://github.com/kingychiu/opencode-kimi-meter) — reference for the Kimi Coding `/usages` payload field mapping.

## License

MIT — see [LICENSE](LICENSE).
