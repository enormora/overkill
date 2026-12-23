# Browser Capability Proofs

Experimental results for the request-prevention, attempt-observation, caching,
service-worker, and remote paths that desired browser guarantees depend on.
Run once in December 2026. This is evidence for the listed versions, not a
regression suite. The [browser integration proposal](./browser-integration-proposal.md#prevention-and-fail-fast-guarantees)
explains why each capability matters.

## Main Findings

- Playwright routing alone cannot prevent forbidden requests. Redirects and
    shared workers reach the denied server in all three engines, and routing
    disables the HTTP cache.
- One proxy per browser context prevented every tested HTTP request in Chromium
    and Firefox, while warm caching and service workers kept working.
- WebKit on macOS bypasses the proxy for some loopback traffic, including all
    tested HTTPS. Prevention held for host names that only the proxy resolves,
    except that plain `ws://` does not work through the proxy at all.
- HTTPS path and method rules need TLS inspection. Only Chromium passed with
    explicitly configured trust.
- A repeated image load in the same document is invisible through Playwright in
    every engine. A policy fixed before the application starts avoids the gap.

## Tested Versions

| Component         | Version                                                   |
| ----------------- | --------------------------------------------------------- |
| `playwright-core` | 1.66.0                                                    |
| Chromium          | 160.0.8195.19, headless shell                             |
| Firefox           | 162.0, Playwright build                                   |
| WebKit            | Playwright build 2405                                     |
| `proxy-chain`     | 3.0.4                                                     |
| `mockttp`         | 4.7.0                                                     |
| `puppeteer-core`  | 26.3.0, with the Chromium above and stock Firefox 162.0.2 |
| Host              | macOS 15.7.8 on x86-64, Node 26.15.0                      |

## Method

An allowed and a denied server listened on separate loopback ports and recorded
every connection, request, and upgrade. A cell passes only when no connection
at all reaches the denied server. A bare TLS handshake is a failure.

For the prevention, caching, and service-worker tables, each cell combines:

- three control runs without a mechanism, which must reach the denied server
- three permissive runs with the mechanism active but denying nothing, which
    must also reach it, so a broken path does not count as prevention
- ten guarded runs, where one leak rejects the cell

An allowed request after each scenario and a short wait precede the check for
arrivals. Cached cases load the resource while it is allowed and deny it
afterwards in the same context. The remaining checks ran ten times each, except
the idle-connection check, which ran three times. Passing Playwright results
were reproduced with freshly downloaded browsers.

The mechanisms are:

- **Routing:** `browserContext.route` and `browserContext.routeWebSocket`
- **Proxy:** one local `proxy-chain` server per context, set through the public
    `proxy` context option
- **CDP:** `browserContext.newCDPSession` with `Fetch.enable`, Chromium only
- **TLS inspection:** one local `mockttp` proxy per context

## Prevention

`yes` is supported, `no` is rejected, and `?` is inconclusive because the
control run did not show the behavior. The WebKit proxy column is for loopback
destinations. [Named hosts](#webkit-and-loopback-destinations) differ.

| Request over HTTP                               | Chromium routing | Chromium proxy | Chromium CDP | Firefox routing | Firefox proxy | WebKit routing | WebKit proxy |
| ----------------------------------------------- | ---------------- | -------------- | ------------ | --------------- | ------------- | -------------- | ------------ |
| Fetch, form, script, image, iframe, EventSource | yes              | yes            | yes          | yes             | yes           | yes            | yes          |
| Navigation                                      | yes              | yes            | yes          | yes             | yes           | no             | yes          |
| First request of a popup                        | yes              | yes            | no           | yes             | yes           | yes            | yes          |
| Redirected fetch and 307 POST                   | no               | yes            | yes          | no              | yes           | no             | yes          |
| Redirected navigation                           | no               | yes            | yes          | no              | yes           | no             | no           |
| Dedicated worker fetch and `importScripts`      | yes              | yes            | yes          | yes             | yes           | yes            | yes          |
| Dedicated worker redirect                       | no               | yes            | yes          | no              | yes           | no             | yes          |
| Shared worker fetch                             | no               | yes            | no           | no              | yes           | no             | yes          |
| Service worker fetch and `importScripts`        | yes              | yes            | no           | no              | yes           | no             | yes          |
| Service worker script update                    | no               | yes            | no           | no              | yes           | no             | yes          |
| WebSocket from a page                           | yes              | yes            | no           | yes             | yes           | yes            | no           |
| WebSocket from a dedicated or shared worker     | no               | yes            | no           | no              | yes           | no             | no           |
| Prefetch                                        | yes              | yes            | yes          | yes             | yes           | ?              | ?            |
| Beacon                                          | yes              | yes            | no           | yes             | yes           | yes            | yes          |
| Keepalive fetch during close                    | no               | yes            | no           | no              | yes           | no             | no           |
| Preconnect                                      | ?                | ?              | ?            | ?               | ?             | no             | no           |

Most rejections leaked in ten of ten runs. The Chromium CDP beacon leaked in one
of ten. WebKit routing blocks the navigation request, but a connection still
opens. In the WebKit proxy column, WebSockets, keepalive, and preconnect are
rejected because permitted traffic did not arrive either.

### WebKit And Loopback Destinations

With a context proxy configured, WebKit connected directly to loopback
addresses for HTTPS, secure WebSockets, redirected navigations, and same-origin
redirects. The same checks with `.test` names, resolved only by the proxy, gave:

| WebKit request to a named host                           | Proxy prevention |
| -------------------------------------------------------- | ---------------- |
| HTTP and HTTPS fetch, redirected fetch                   | yes              |
| HTTP and HTTPS redirected navigation                     | yes              |
| `wss://` from a page, dedicated worker, or shared worker | yes              |
| HTTPS service-worker fetch, with its responses working   | yes              |
| `ws://` from a page, dedicated worker, or shared worker  | no               |

Permitted `ws://` connections fail as well. Chromium and Firefox used the proxy
for both kinds of destination.

### Path And Method Rules

| Mechanism                              | Chromium                 | Firefox                  | WebKit                      |
| -------------------------------------- | ------------------------ | ------------------------ | --------------------------- |
| Routing, HTTP or HTTPS                 | no, misses redirect hops | no, misses redirect hops | no, misses redirect hops    |
| Proxy, HTTP                            | yes                      | yes                      | named hosts only            |
| Proxy, HTTPS                           | destination rules only   | destination rules only   | destination, named hosts    |
| CDP, HTTP or HTTPS                     | page requests only       | not available            | not available               |
| TLS inspection, explicitly trusted     | yes                      | not validated            | not validated               |
| TLS inspection, certificate checks off | breaks cache and workers | passes                   | no, loopback bypasses proxy |
| TLS inspection, authority not trusted  | page fails to load       | page fails to load       | page fails to load          |

Chromium trust used `--ignore-certificate-errors-spki-list` with the
fingerprint of the generated authority. That configuration also kept permitted
secure WebSockets, warm caching, and a service-worker response working. With
certificate checks off, Chromium stopped reusing its cache and refused to
register the service worker. No public Playwright option was found to trust one
authority in Firefox or WebKit. Turning checks off is not explicit trust.

Permitted `wss://` from a Chromium shared worker failed through the proxy with
certificate checks off. It was not tested with a trusted certificate.

A proxy denial of plain HTTP reaches the application as a 403 response, not as
a network error.

## Observation Of Cached Attempts

Here the resource is available without the network, and the question is whether
the forbidden attempt is still observed.

| Attempt served by                    | Chromium routing | Chromium proxy | Chromium CDP | Firefox routing | Firefox proxy | WebKit routing | WebKit proxy |
| ------------------------------------ | ---------------- | -------------- | ------------ | --------------- | ------------- | -------------- | ------------ |
| HTTP cache                           | yes              | yes            | yes          | yes             | yes           | ?              | ?            |
| Service worker                       | yes              | yes            | yes          | yes             | yes           | yes            | yes          |
| Image loaded again after navigation  | yes              | yes            | yes          | yes             | no            | yes            | yes          |
| Script loaded again in same document | no               | no             | no           | yes             | yes           | yes            | no           |
| Image loaded again in same document  | no               | no             | no           | no              | no            | no             | no           |

The proxy never sees these attempts. In the proxy columns the observation comes
from Playwright's context `request` event.

`puppeteer-core` was tried for the same-document rows. Over WebDriver BiDi with
stock Firefox it reported every repeated image and script. With Chromium it
reported none, over CDP or BiDi. Its prevention was not tested.

When the policy denied the resource from the start, both loads failed, nothing
arrived, and an attempt was observed in every engine with every mechanism. The
gap therefore concerns policies that become stricter while a document is open.

## Caching And Service Workers Under Prevention

| Behavior                                             | Chromium routing | Chromium proxy | Chromium CDP | Firefox routing | Firefox proxy | WebKit routing | WebKit proxy |
| ---------------------------------------------------- | ---------------- | -------------- | ------------ | --------------- | ------------- | -------------- | ------------ |
| Warm HTTP cache: three loads, one request            | no               | yes            | yes          | no              | yes           | ?              | ?            |
| Service-worker response, with its own fetches denied | yes              | yes            | no           | no              | yes           | no             | yes          |

The WebKit build requested a cacheable resource three times for three loads
even without a mechanism, so it offers no warm-cache baseline here.

## Sessions And Native Routes

- Two concurrent contexts kept their denials separate in every engine and
    mechanism. Closing one left the other guarded, and no requests arrived after
    both closed.
- Firefox kept idle proxy connections open for more than three seconds after
    its context closed. They were gone within eight, or once the proxy closed.
- A page route calling `route.continue` or `route.fetch` bypasses a guard
    installed as a context route. `route.fallback` preserves it. The proxy blocked
    all of these cases.
- Fulfilling a page route with an unfollowed redirect response hung in WebKit.

## Remote Sessions

The Playwright server ran as a separate process on the same machine. Tracing
the process behind each application connection shows whether traffic really
passed through the client tunnel.

| Capability                                  | Chromium | Firefox | WebKit |
| ------------------------------------------- | -------- | ------- | ------ |
| Control and `exposeBinding` results         | yes      | yes     | yes    |
| Tunnel with `launchServer`                  | no       | no      | no     |
| Tunnel with `playwright run-server`         | yes      | yes     | no     |
| Disconnect signalled, pending call rejected | yes      | yes     | yes    |
| Proxy prevention, including redirects       | yes      | yes     | no     |
| Warm cache with the proxy                   | yes      | yes     | ?      |
| Service-worker response with the proxy      | yes      | yes     | yes    |

Both tunnel rows set `exposeNetwork` to `<loopback>`. With `launchServer` the
application loaded, but the connection came from the browser side. Reachability
alone is therefore not evidence of a tunnel. Disconnect was tested by killing
the server; the action before the disconnect was not replayed.

The browser side also opened the connection to the context proxy itself, even
with a working tunnel. On separate machines the proxy must be reachable from
the browser host. The WebKit prevention failure is the redirected navigation
described [above](#webkit-and-loopback-destinations).

## Consequences For Dependent Work

- **Request prevention:** requires a proxy per context. Routing can add mocks
    but cannot be the guard.
- **Forbidden-attempt checks:** need both the proxy and browser request events.
    Tightening a policy while a document is open is unsupported, except where the
    table above shows observation.
- **Warm-cache benchmarks:** supported in Chromium and Firefox with a proxy.
- **Service-worker journeys:** supported in all three engines with a proxy,
    subject to the WebKit loopback limits.
- **WebKit guards:** require named hosts resolved by the proxy and exclude
    `ws://`. Reject protected loopback targets.

## Not Validated

- Linux, Windows, headed browsers, and branded browser channels
- separate machines and cloud browser providers
- WebRTC, WebTransport, HTTP/2, HTTP/3, and browser extensions
- WebKit named hosts for rows missing from the named-host table
- Cache Storage reads and cached attempts made inside workers
- Playwright's own WebDriver BiDi support: its source contains such channels,
    but the public types and the documentation checked do not mention them
- any combination that no table row covers

New versions of a listed component need new evidence.
