# Signal-Sketch

A diagram editor for audio, video, control and network system diagrams, aimed at pre-sales proposals and design documents.

Place devices, define their ports, and connect ports with the mouse. Lines are routed automatically and colored by signal type.

> Status: working prototype, being evaluated with its first users. The name is provisional.

![Signal-Sketch (light theme)](assets/screenshot-light.png)

<details><summary>Dark theme</summary>

![Signal-Sketch (dark theme)](assets/screenshot-dark.png)

</details>

The diagram shown is the sample in [docs/sample_diagram.json](docs/sample_diagram.json); all device names and model numbers are fictitious.

## Features

- Devices with port groups (signal type, direction, side, count, start number); ports can be moved one by one or several at once, and port names can be shown on the diagram
- Port-to-port connections with automatic orthogonal routing, colored by signal type
- Issue list for suspicious connections (different signal types, input-to-input / output-to-output)
- Connector labels on cable ends and an info box (IP address etc.) on each device
- Multiple pages, switched with tabs below the diagram; ports on different pages can be connected, shown as destination tags on both pages (tags can be moved)
- Device status for renovation drawings: existing, new, to be removed (marked with text as well as color)
- Right-click a port to pick its destination from a list; right-drag to box-select ports
- Grouping frames (e.g. Rack, Table) whose membership follows position
- Editable legend (signal types), with sub-signals (e.g. control LAN under LAN); connections within one signal family raise no mismatch issue
- Adjustable page size (16:9 presets or custom) and zoom
- Devices with a quantity show one set of ports per unit
- Box-select several devices to delete, copy, move, align or space them evenly; Shift+drop a device from the palette to add several in a row
- Connect many ports at once (box-select ports, drag them onto a destination; it continues into the other devices of the same frame)
- Right-click menu, copy / paste / duplicate, light / dark / automatic color theme
- Text-only notes on the diagram, with any text color and size
- Export: JSON (save/open), SVG and PNG (follow the current light/dark theme; text kept as real text, so it pastes into PowerPoint; device images are included, but whether PowerPoint shows images inside an SVG has not been verified, so PNG is the safe choice for them), CSV device list and cable list
- Import a device list (CSV) to create a first draft of devices and frames (no connections); the header row must match the exported CSV exactly. Details in the user guide; a sample is in [docs/sample_devices.csv](docs/sample_devices.csv)
- Set your own images on devices (PNG / JPEG / WebP, stored inside the diagram file) and change device sizes
- Register a placed device (name, ports, image and size) in the diagram and reuse it from the palette
- Japanese / English UI switching
- Runs from a single HTML file opened in a browser: no server, no installation

Not yet available: direct `.pptx` export.

## Using it

Build it (see [Development](#development)), then open `dist/index.html` in Edge or Chrome. It starts with an empty diagram. See the user guide: [English](docs/manual_EN.md) / [日本語](docs/manual_JP.md). An illustrated HTML version is also provided ([English](docs/manual_EN.html) / [日本語](docs/manual_JP.html)); GitHub shows HTML as source, so download or clone the repository and open the file in a browser. The Markdown files are the source: after editing them, run `npm run manual` to regenerate the HTML.

Samples (all device names and model numbers in them are fictitious):

- [docs/sample_diagram.json](docs/sample_diagram.json): a small diagram. Use "Open" to load it.
- [docs/sample_devices.csv](docs/sample_devices.csv): an example device list for "Import device list".

## Project layout

| Path | Purpose |
|---|---|
| `src/` | Source code |
| `tests/` | Unit tests |
| `assets/` | Screenshots used in this README |
| `docs/` | User-facing documentation, a sample diagram and a sample device list |
| `licenses/` | License texts of bundled third-party software |
| `.github/` | Dependabot configuration |

## Development

Requires Node.js (developers only; end users need nothing but a browser).

```
npm ci             # installs exactly the versions in package-lock.json
npm run typecheck
npm test
npm run build      # produces dist/index.html, a single self-contained file
npm run audit      # checks the dependencies for known vulnerabilities
```

`npm run build:e2e` makes a separate build (`dist-e2e/`, not distributed) that exposes `window.__app` when opened with `?debug=1`, for automated browser checks. The normal build contains no such hook.

## Security notes

- The app runs entirely in the browser. It makes no network requests and sends no data anywhere; the only things it stores in the browser are your language and color theme (light/dark) settings.
- Files you open are checked before use (structure, the type of every field, references, limits on file size, quantities, port counts and the size of a page, and the format and size of every embedded image), and every name from a file is escaped before it is shown. Even so, open diagram files only from sources you trust.
- Images you add are processed in the browser only: the type and pixel count are checked from the file header before decoding, then the image is shrunk and re-encoded. SVG images are not accepted.
- The build output carries a Content-Security-Policy that forbids network access, external resources and form submission.
- CSV exports prefix values that start with `=`, `+`, `-` or `@` with `'` so spreadsheet software does not run them as formulas; the CSV import removes that mark again.

To report a security problem, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). You are free to use, copy, modify and distribute it.

## Third-party software and trademarks

The build output bundles [maxGraph](https://github.com/maxGraph/maxGraph) (Apache License 2.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).

Images you set on devices are yours: you are responsible for the rights to them (copyright, trademarks and so on). The project ships no device images.

Product and company names mentioned here (for example PowerPoint, Excel, Edge, Chrome, Firefox, Safari, HDMI, USB) belong to their respective owners and are used only to describe compatibility. This project is not affiliated with them.

## Setup after cloning

Apply the local-only exclusions to `.git/info/exclude` (it is not shared through Git). Add these entries individually: `.sample/`, `.tasks/`, `.docs/`, `.agents/`, `.scratch/`, `.scripts/`, `.env`.
