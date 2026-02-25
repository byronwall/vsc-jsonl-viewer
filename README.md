# JSONL Workspace Viewer

Live JSONL discovery plus a focused viewer for debugging structured logs directly inside VS Code.

`JSONL Workspace Viewer` scans your workspace for JSONL log files (`.jsonl`, `.ndjson` by default), keeps a recent-files list up to date, and opens logs in a rich viewer that supports:

- per-line JSON parsing
- structured key/value inspection
- raw JSON mode
- log level chips and filtering
- text search across entries
- quick jump to original line in the source file

![](docs/main-view.png)

## Features

### 1) Workspace discovery + live updates

- Indexes JSONL files in the open workspace folder.
- Watches for file create/change/delete events and updates automatically.
- Excludes heavy/system folders:
  - `node_modules`
  - `.venv`
  - `.git`

### 2) Recent Logs tree view

- Adds an **activity bar view container**: **JSONL Logs**.
- Shows **Recent Logs** sorted by last modified time.
- Each item includes:
  - compact entry count
  - relative file name
  - age (e.g. `5m ago`)
  - file size
- Clicking a file opens it in the JSONL Viewer panel.

### 3) Rich JSONL viewer panel

Opens in an editor tab as **JSONL Viewer** and provides:

- **Entry list** with title/message previews
- **Severity chips** (`TRACE`, `DEBUG`, `INFO`, `NOTICE`, `WARN`, `ERROR`, `CRIT`, `FATAL`)
- **Count badges** per severity and global total
- **Text filter** (`title / text` style filtering)
- **Structured view** (recursive table rendering for objects/arrays)
- **Raw JSON view** (pretty-printed)
- **Copy actions**
  - copy selected row
  - copy raw JSON
  - copy any nested value
- **Open Text** action
  - opens original file in the editor
  - jumps to the selected line when possible

### 4) Robust parsing behavior

- Parses one JSON object per non-empty line.
- Skips blank lines.
- Shows parse errors for malformed lines (up to the first few errors).
- Continues rendering valid lines even if some lines fail to parse.

## Commands

Open the Command Palette (`Cmd+Shift+P`) and run:

- `JSONL Viewer: Refresh` (`jsonlViewer.refresh`)
  - re-runs workspace discovery and refreshes the tree/viewer
- `JSONL Viewer: Open Log` (`jsonlViewer.openLog`)
  - opens a selected log file in the JSONL Viewer
- `JSONL Viewer: Reveal Browser` (`jsonlViewer.revealBrowser`)
  - brings the JSONL Viewer panel to front
- `JSONL Viewer: Show Output` (`jsonlViewer.showOutput`)
  - opens extension output logs for troubleshooting

## Settings

This extension contributes:

### `jsonlViewer.maxRecent`

- Type: `number`
- Default: `60`
- Range: `5` to `500`
- Controls how many files appear in **Recent Logs**.

### `jsonlViewer.extensions`

- Type: `string[]`
- Default: `[".jsonl", ".ndjson"]`
- Controls which file extensions are treated as JSONL logs.

Example `settings.json`:

```json
{
  "jsonlViewer.maxRecent": 100,
  "jsonlViewer.extensions": [".jsonl", ".ndjson", ".logjson"]
}
```

## Requirements

- VS Code `^1.95.0`
- A folder/workspace open in VS Code

> Note: The extension indexes the first workspace folder for discovery.

## How to use

1. Open the repository/folder containing JSONL logs.
2. Click **JSONL Logs** in the Activity Bar.
3. Select a file from **Recent Logs**.
4. Use severity chips and text filter to narrow entries.
5. Select an entry to inspect structured/raw data.
6. Click **Open Text** to jump back to the source file.

## Output & diagnostics

Use **JSONL Viewer: Show Output** to open the `JSONL Workspace Viewer` output channel.

The extension logs:

- activation and initialization steps
- file discovery refresh events
- watcher updates
- command invocations
- webview messaging and load errors

This is the best place to diagnose discovery/configuration issues.

## Limitations / Notes

- Discovery excludes `node_modules`, `.venv`, and `.git` by design.
- Large JSONL files are read and parsed client-side in full; very large files may take longer to open.
- Parsing assumes one valid JSON object per non-empty line.

## Development

### Install dependencies

```bash
pnpm install
```

### Build

```bash
pnpm run compile
```

### Watch mode

```bash
pnpm run watch
```

### Launch Extension Development Host

```bash
pnpm run dev:host
```

### Package as VSIX

```bash
pnpm run package:vsix
```

### Install packaged VSIX locally

```bash
pnpm run install:vsix
```

### Build + install in one step

```bash
pnpm run build:install
```

## Extension layout

- `src/extension.ts` — activation, command wiring, config handling
- `src/discovery.ts` — file discovery + watcher logic
- `src/tree.ts` — Recent Logs tree provider/items
- `src/browserView.ts` — webview panel lifecycle + host messaging
- `media/viewer.html` / `media/viewer.js` / `media/viewer.css` — viewer UI
- `src/logging.ts` — output channel logger

## Release Notes

### 0.0.1

- Initial release
- Workspace JSONL discovery with live updates
- Recent Logs activity bar view
- Rich JSONL webview (structured/raw, filtering, copy actions)
- Output channel diagnostics and commands
