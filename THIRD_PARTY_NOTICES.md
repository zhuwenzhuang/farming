# Third Party Notices

Farming is distributed under [MITNC-1.0](./LICENSE). Third-party software
and external tools retain their own licenses.

## Earlier Farming Contributions

The following notice applies to contributions previously distributed under
the MIT License. It does not grant MIT rights to new MITNC-1.0 contributions.

```text
MIT License

Copyright (c) 2026 Farming Code contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled Production Dependencies

Farming's app bundle installs the production dependency tree pinned by
`package.json` and `package-lock.json`. Package-level license files are
preserved in bundled `node_modules` when bundled dependencies are enabled.
Monaco, Mermaid, VTable, and heic-to are compiled into browser assets rather than shipped
as duplicate source dependency trees. Their dependency license and notice files
are preserved in `dist/frontend-licenses.txt` during the frontend build.

## Direct Application Dependencies

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `@a2a-js/sdk` | 1.3.0 | Apache-2.0 | A2A Agent communication protocol client and server |
| `@agentclientprotocol/sdk` | 2.16.1 | Apache-2.0 | ACP JSON-RPC client and protocol types |
| `@visactor/vtable` | 1.26.8 | MIT | Virtualized read-only spreadsheet rendering |
| `@xterm/addon-clipboard` | 0.2.0 | MIT | Browser terminal clipboard integration |
| `@xterm/addon-fit` | 0.11.0 | MIT | Browser terminal sizing |
| `@xterm/addon-search` | 0.16.0 | MIT | Browser terminal search |
| `@xterm/addon-serialize` | 0.14.0 | MIT | Terminal screen serialization |
| `@xterm/addon-webgl` | 0.19.0 | MIT | CRT terminal GPU renderer |
| `@xterm/headless` | 6.0.0 | MIT | Backend terminal screen state |
| `@xterm/xterm` | 6.0.0 | MIT | Browser terminal renderer |
| `@zumer/snapdom` | 2.23.1 | MIT | Pet rest-scene DOM capture |
| `chokidar` | 5.0.0 | MIT | Filesystem watching |
| `compression` | 1.8.2 | MIT | HTTP response compression |
| `diff` | 9.0.0 | BSD-3-Clause | Character-level diff ranges for code review |
| `express` | 5.2.1 | MIT | HTTP API server |
| `heic-to` | 1.5.2 | LGPL-3.0 | HEIC/HEIF image decoding in an isolated browser worker |
| `highlight.js` | 11.11.1 | BSD-3-Clause | Syntax highlighting |
| `katex` | 0.18.2 | MIT | Mathematical notation rendering |
| `lucide` | 1.47.0 | ISC | Bundled visualization fragment icons |
| `material-icon-theme` | 5.36.1 | MIT | File and folder icons |
| `mermaid` | 11.16.1 | MIT | Diagram rendering |
| `micromark-core-commonmark` | 2.0.3 | MIT | CommonMark emphasis parsing with Chinese punctuation support |
| `micromark-util-types` | 2.0.2 | MIT | CommonMark tokenizer and parser types |
| `monaco-editor` | 0.55.1 | MIT | Lightweight code editor |
| `node-pty` | 1.2.0-beta.12 | MIT | Native pseudo-terminal integration |
| `qrcode-generator` | 2.0.4 | MIT | Browser share QR generation |
| `react` | 19.2.4 | MIT | Frontend UI framework |
| `react-arborist` | 3.10.5 | MIT | Tree view UI |
| `react-dom` | 19.2.4 | MIT | React DOM renderer |
| `react-markdown` | 10.1.0 | MIT | Markdown rendering |
| `react-zoom-pan-pinch` | 4.2.0 | MIT | Diagram zoom and pan gestures |
| `rehype-highlight` | 7.0.2 | MIT | Markdown syntax-highlighting integration |
| `rehype-katex` | 7.0.1 | MIT | Markdown math rendering integration |
| `remark-gfm` | 4.0.1 | MIT | GitHub Flavored Markdown support |
| `remark-math` | 6.0.0 | MIT | Markdown math syntax support |
| `remark-parse` | 11.0.0 | MIT | Markdown syntax tree parsing for virtual preview sections |
| `saxes` | 6.0.0 | ISC | Bounded Office document XML text parsing |
| `tar` | 8.0.4 | BlueOak-1.0.0 | Safe extraction of version-locked startup dependency archives |
| `unpdf` | 1.8.1 | MIT (includes Apache-2.0 PDF.js) | PDF document text extraction |
| `unified` | 11.0.5 | MIT | Markdown parser pipeline for virtual preview sections |
| `vscode-jsonrpc` | 9.0.1 | MIT | Language Server JSON-RPC stream transport |
| `vscode-languageserver-protocol` | 3.18.2 | MIT | Language Server Protocol types and contracts |
| `ws` | 8.23.1 | MIT | WebSocket server/client support |
| `xlsx` | 0.20.3 | Apache-2.0 | XLSX and delimited-text workbook parsing |
| `yaml` | 2.9.0 | ISC | YAML parsing |
| `yauzl` | 3.4.0 | MIT | Validated managed ZIP archive parsing |
| `zod` | 4.6.7 | MIT | MCP tool input schema validation |

## Vendored Assets

User-directory installations select Node.js 22.23.2 from the platform-specific
`node-linux-x64`, `node-linux-arm64`, `node-darwin-x64`, or
`node-bin-darwin-arm64` npm carrier (MIT, with its included third-party licenses),
and npm 12.1.0 (Artistic-2.0). The npm image includes the GNU C Library
2.28-10+deb10u4 compatibility runtime (LGPL-2.1-or-later) from the official Debian
security archive under `dist/runtime/glibc228`. Its notice identifies the pinned
build and source. The separately pinned carrier supplies only GCC runtime
libraries under GPL-3.0 with the GCC
Runtime Library Exception. License texts accompany the libraries and are
preserved under `backend/data/LICENSE.glibc`, `LICENSE.gcc`, and
`LICENSE.gcc-runtime`.

Farming builds version- and SHA-256-locked ACP runtime files from these exact
development dependencies and ships their license texts beside the runtime
files under `dist/acp/`:

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `@agentclientprotocol/codex-acp` | 2.18.0 | Apache-2.0 | Reviewed and patched Codex ACP adapter |
| `@openai/codex` | 0.180.0 | Apache-2.0 | Codex executable discovery and launch bridge; platform CLI binaries are excluded |
| `@agentclientprotocol/claude-agent-acp` | 0.119.2 | Apache-2.0 | Claude Code ACP adapter |
| `@agentclientprotocol/sdk` | 2.16.1 | Apache-2.0 | Protocol runtime bundled inside the Codex and Claude ACP adapters |
| `diff` | 9.0.0 | BSD-3-Clause | Exact patch generation bundled inside the Claude ACP adapter |
| `@anthropic-ai/claude-agent-sdk` | 0.3.355 | Anthropic commercial terms | Claude Agent SDK bridge; platform CLI binaries are excluded |
| `pi-acp` | 0.0.35 | MIT | Pi ACP adapter, with Farming Agent Home isolation and bootstrap patches |
| `@agentclientprotocol/sdk` | 0.26.0 | Apache-2.0 | Protocol runtime bundled inside the Pi ACP adapter |
| `zod` | 4.6.7 | MIT | Schema validation bundled inside the Pi ACP adapter |

Farming also embeds the pinned native ripgrep 15.2.0 executable for Project
Files search. ripgrep is dual-licensed under MIT or the Unlicense; Farming uses
it under the Unlicense.

The npm distribution declares the exact Codex CLI 0.174.0 and Claude Agent SDK
CLI package 0.3.333 platform carriers as optional dependencies and embeds the
reviewed `agent-browser` 0.32.3-farming.1 platform artifacts, built from upstream
0.32.3 with the Chrome stderr-drain fix from upstream PR #1527 and a launch-path
regression test. This is a Farming-built revision, not an upstream release.
Other release forms may
prepare the same exact artifacts in a private runtime cache. These artifacts
remain independent works under their own terms. Farming accepts only the
version-locked sources and integrity values declared
by its release manifest. The `agent-browser` license text is included at
`backend/data/LICENSE.agent-browser`.

The optional Computer plugin interoperates with the version-pinned Cua Driver
0.36.0 and `trycua/xfce-cua` container image. Preparation downloads and verifies
the official Driver separately; Farming does not bundle that container image
in its release package. Cua is licensed under MIT; its license
text is included at `backend/data/LICENSE.cua`.

Farming's monochrome Pi launch icon is copied from the `pi-acp` entry in the
[ACP Registry](https://github.com/agentclientprotocol/registry/tree/0b3f7a7197452251a08d87ce8339fbbd707049f5/pi-acp),
which declares the agent under the MIT License, Copyright (c) 2025 Sergii
Kozak.

Farming's dynamic-pinning bell icon is copied from
[Lucide Icons](https://lucide.dev/icons/bell), licensed under the ISC License,
Copyright (c) 2026 Lucide Icons and Contributors.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.

Farming's `screen-full` glyph is copied from
[Visual Studio Code Codicons](https://github.com/microsoft/vscode-codicons/tree/1c47ab36a4bb845c437866405c2fa67b8ca0fe36),
licensed under CC BY 4.0, Copyright (c) Microsoft Corporation.

Farming's Reveal in Explorer icon uses the
[`target` icon from Microsoft Codicons](https://github.com/microsoft/vscode-codicons/blob/80617137f764487b13bacee11837da0b5dbb85a3/src/icons/target.svg),
Copyright (c) Microsoft Corporation, licensed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
The SVG path is unchanged; Farming adapts the wrapper to a shared React
component with inherited color and accessibility attributes.

If vendored assets are updated, keep this notice in sync with the package name,
version, and license.

Farming's TypeScript token-history scanner adapts the cumulative Codex
accounting and copied-prefix classification semantics from
[`CodexBar`](https://github.com/steipete/CodexBar) 0.45.2 at commit
`91560ca98e776b96fdf910d4a0423c2f0c07a3b9` (MIT, Copyright (c) 2026 Peter
Steinberger). It adapts Claude assistant usage extraction, streaming message-id
deduplication, and cached-input normalization from
[`cc-statistics`](https://github.com/androidZzT/cc-statistics) 1.1.0 at commit
`c98be0af52bbc7f09a1f277747744ace48d9e014` (MIT, Copyright (c) 2026
androidZzT).

Farming does not bundle either application's runtime. The adapted TypeScript
scanner, incremental filesystem checkpoints, SQLite schema, scan budgeting,
and product result shape are maintained by Farming. Exact source files,
adaptation scope, revisions, and both MIT licenses are retained under
`backend/vendor/usage-parsers/`.

The CRT skin bundles one font file under `frontend/skins/crt/fonts/`:

| Font | License | Purpose |
| --- | --- | --- |

The corresponding license texts are stored beside the font files.

## Adapted Source Code

Farming Browser Connector and its CDP relay adapt the OpenClaw Browser Chrome
extension and extension-relay implementation from commit
`57fabb2c9c35db79956c9aa1e9a1956b09d9a39e`. OpenClaw is licensed under the
MIT License, Copyright (c) 2026 OpenClaw Foundation. Farming keeps the upstream
revision and transformation scope at
`extensions/browser/chrome-extension/upstream/upstream.json`; the retained MIT
license is stored beside it as `LICENSE.openclaw`. Farming changes product,
protocol, Native Messaging Host, alarm, and tab-group namespaces so the Farming
and OpenClaw extensions can be installed together without sharing pairing data
or browser authority.

Farming's managed Language Server registry, root discovery, stdio client, and
launch behavior adapt the OpenCode LSP implementation from commit
`1882c33827cf0ce5c948b69ab5a87ed8f6790cf8`. OpenCode is licensed under the
MIT License, Copyright (c) 2025 opencode. The retained license is stored at
`extensions/language-server/backend/LICENSE.opencode`.

### Visual Studio Code

Farming's terminal link parser adapts Visual Studio Code's `terminalLinkParsing.ts`.
Farming's Git history swimlane transform and graph-row renderer adapt the
Visual Studio Code SCM history graph from Microsoft Visual Studio Code commit
`0217c2f1a0defc7fdbfb4feba74e71e366de6822`. The adapted files retain the
Microsoft copyright and MIT license header. Visual Studio Code is licensed
under the MIT License:
https://github.com/microsoft/vscode/blob/0217c2f1a0defc7fdbfb4feba74e71e366de6822/LICENSE.txt

```text
MIT License

Copyright (c) 2015 - present Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled Data

Farming includes a generated Chinese poetic token word list at
`backend/data/chinese-poetic-words.json`. It is derived from the
`chinese-poetry/chinese-poetry` dataset, licensed under MIT:
https://github.com/chinese-poetry/chinese-poetry.

The generated file stores the source commit and selected corpus directories.
The original corpus is not bundled in the runtime package.

## Development And Build Dependencies

Farming also uses development-time tools such as TypeScript, Vite, ESLint,
Playwright, Puppeteer, esbuild, and package builders. These tools are not part
of the app runtime dependency set unless a release artifact explicitly embeds
their code.

## External Interoperability

Farming can launch or observe coding-agent CLIs installed by the user, including
OpenCode and the terminal forms of OpenAI Codex CLI and Anthropic Claude Code.
The structured ACP runtime includes reviewed Codex and Claude adapter code, but
Farming does not bundle a platform Codex or Claude Code CLI inside its package.
The adapters use the exact system or verified startup-cache executable prepared
by the Farming launcher. Those tools remain separate projects governed by their
own terms and licenses.

Farming is not affiliated with, sponsored by, or endorsed by OpenAI, Anthropic,
Microsoft, or the maintainers of the third-party projects listed above.

## Design References

Farming Code's interface design references Visual Studio Code and Codex.
Farming's browser-based approach to terminal and coding-agent sessions also
draws on the idea explored by
[VibeTunnel](https://github.com/amantus-ai/vibetunnel). These design references
are separate from the software and assets identified above.

## Vendored JsDiff License

The Claude ACP runtime embeds JsDiff 9.0.0 with the following license:

```text
BSD 3-Clause License

Copyright (c) 2009-2015, Kevin Decker <kpdecker@gmail.com>
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
