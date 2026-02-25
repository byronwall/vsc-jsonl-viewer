import * as path from "node:path";
import * as vscode from "vscode";
import { JsonlLogger } from "./logging";
import { DiscoverySnapshot, JsonlFileEntry } from "./types";

const HARD_EXCLUDED_SEGMENTS = new Set(["node_modules", ".venv", ".git"]);

export class JsonlDiscoveryService implements vscode.Disposable {
  private readonly onDidChangeEmitter =
    new vscode.EventEmitter<DiscoverySnapshot>();
  public readonly onDidChange = this.onDidChangeEmitter.event;

  private readonly files = new Map<string, JsonlFileEntry>();
  private readonly watcherDisposables: vscode.Disposable[] = [];

  constructor(
    private readonly workspaceRoot: vscode.Uri,
    private readonly getExtensions: () => string[],
    private readonly logger?: JsonlLogger,
  ) {}

  public async start(): Promise<void> {
    this.logger?.info("Discovery start", {
      workspaceRoot: this.workspaceRoot.fsPath,
    });
    await this.refresh();
    this.startWatcher();
  }

  public async refresh(): Promise<void> {
    const rootPath = this.workspaceRoot.fsPath;
    const extensions = normalizeExtensions(this.getExtensions());
    const includePattern = buildIncludeGlob(extensions);
    const excludePattern = "**/{node_modules,.venv,.git}/**";
    this.logger?.info("Discovery refresh begin", {
      rootPath,
      extensions,
      includePattern,
      excludePattern,
    });

    const uris = await vscode.workspace.findFiles(
      new vscode.RelativePattern(this.workspaceRoot, includePattern),
      new vscode.RelativePattern(this.workspaceRoot, excludePattern),
    );

    this.files.clear();
    await Promise.all(
      uris.map(async (uri) => {
        if (containsHardExcludedSegment(uri.fsPath)) {
          return;
        }
        const entry = await this.createEntry(uri.fsPath);
        if (entry) {
          this.files.set(entry.relativePath, entry);
        }
      }),
    );

    this.logger?.info("Discovery refresh complete", {
      discoveredFileCount: this.files.size,
    });

    this.fireChange();
  }

  public getSnapshot(): DiscoverySnapshot {
    const files = [...this.files.values()].sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) {
        return b.mtimeMs - a.mtimeMs;
      }
      return a.relativePath.localeCompare(b.relativePath);
    });

    return {
      files,
      generatedAt: Date.now(),
    };
  }

  public getByRelativePath(relativePath: string): JsonlFileEntry | undefined {
    return this.files.get(toPosix(relativePath));
  }

  public async resolveRelativePath(
    uri: vscode.Uri,
  ): Promise<string | undefined> {
    const rootPath = this.workspaceRoot.fsPath;
    if (!uri.fsPath.startsWith(rootPath)) {
      return undefined;
    }

    const relativePath = toPosix(path.relative(rootPath, uri.fsPath));
    if (!relativePath || containsHardExcludedSegment(uri.fsPath)) {
      return undefined;
    }

    if (!this.files.has(relativePath)) {
      const entry = await this.createEntry(uri.fsPath);
      if (!entry) {
        return undefined;
      }
      this.files.set(entry.relativePath, entry);
      this.fireChange();
    }

    return relativePath;
  }

  private startWatcher(): void {
    const extensions = normalizeExtensions(this.getExtensions());
    const includePattern = buildIncludeGlob(extensions);
    this.logger?.info("Starting VS Code watcher", {
      workspaceRoot: this.workspaceRoot.fsPath,
      extensions,
      includePattern,
    });

    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(this.workspaceRoot, includePattern),
      false,
      false,
      false,
    );

    const onAddOrChange = async (uri: vscode.Uri): Promise<void> => {
      if (containsHardExcludedSegment(uri.fsPath)) {
        return;
      }
      if (!matchesExtension(uri.fsPath, extensions)) {
        return;
      }
      const entry = await this.createEntry(uri.fsPath);
      if (!entry) {
        this.logger?.warn("Watcher event ignored: could not create entry", {
          uri: uri.fsPath,
        });
        return;
      }
      this.files.set(entry.relativePath, entry);
      this.logger?.info("Watcher upsert", {
        relativePath: entry.relativePath,
        size: entry.size,
        mtimeMs: entry.mtimeMs,
      });
      this.fireChange();
    };

    const onDelete = (uri: vscode.Uri): void => {
      const relativePath = toPosix(
        path.relative(this.workspaceRoot.fsPath, uri.fsPath),
      );
      if (this.files.delete(relativePath)) {
        this.logger?.info("Watcher unlink", { relativePath });
        this.fireChange();
      }
    };

    this.watcherDisposables.push(
      watcher,
      watcher.onDidCreate(onAddOrChange),
      watcher.onDidChange(onAddOrChange),
      watcher.onDidDelete(onDelete),
    );
  }

  private async createEntry(
    absolutePath: string,
  ): Promise<JsonlFileEntry | undefined> {
    try {
      const stat = await vscode.workspace.fs.stat(
        vscode.Uri.file(absolutePath),
      );
      if ((stat.type & vscode.FileType.File) === 0) {
        return undefined;
      }
      const relativePath = toPosix(
        path.relative(this.workspaceRoot.fsPath, absolutePath),
      );
      if (!relativePath || relativePath.startsWith("..")) {
        return undefined;
      }

      return {
        uri: vscode.Uri.file(absolutePath),
        relativePath,
        mtimeMs: stat.mtime,
        size: stat.size,
        logCount: await countJsonlEntries(vscode.Uri.file(absolutePath)),
      };
    } catch {
      return undefined;
    }
  }

  private fireChange(): void {
    this.logger?.info("Discovery snapshot emitted", {
      fileCount: this.files.size,
    });
    this.onDidChangeEmitter.fire(this.getSnapshot());
  }

  public dispose(): void {
    this.logger?.info("Disposing discovery service");
    this.onDidChangeEmitter.dispose();
    for (const disposable of this.watcherDisposables) {
      disposable.dispose();
    }
  }
}

function buildIncludeGlob(extensions: string[]): string {
  const cleaned = extensions.map((extension) => extension.replace(/^\./, ""));
  return cleaned.length > 1
    ? `**/*.{${cleaned.join(",")}}`
    : `**/*.${cleaned[0] ?? "jsonl"}`;
}

function normalizeExtensions(rawExtensions: string[]): string[] {
  const fallback = [".jsonl", ".ndjson"];
  const normalized = rawExtensions
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0)
    .map((value) => (value.startsWith(".") ? value : `.${value}`));

  return normalized.length > 0 ? [...new Set(normalized)] : fallback;
}

function matchesExtension(filePath: string, extensions: string[]): boolean {
  const lower = filePath.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

function containsHardExcludedSegment(candidatePath: string): boolean {
  const segments = toPosix(candidatePath).split("/");
  return segments.some((segment) => HARD_EXCLUDED_SEGMENTS.has(segment));
}

function toPosix(value: string): string {
  return value.split(path.sep).join("/");
}

async function countJsonlEntries(uri: vscode.Uri): Promise<number> {
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    const text = new TextDecoder("utf-8").decode(bytes);
    let count = 0;
    for (const line of text.split(/\r?\n/)) {
      if (line.trim().length > 0) {
        count += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
}
