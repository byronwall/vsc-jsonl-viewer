import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import { JsonlDiscoveryService } from "./discovery";
import { JsonlLogger } from "./logging";

export class JsonlBrowserViewProvider implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private selectedPath: string | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private htmlTemplate: string | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly discovery: JsonlDiscoveryService,
    private readonly logger?: JsonlLogger,
  ) {
    this.logger?.info("Browser panel provider constructed");
    this.disposables.push(
      this.discovery.onDidChange(() => {
        if (!this.panel) {
          return;
        }
        this.logger?.info("Discovery changed; syncing panel data", {
          selectedPath: this.selectedPath,
        });
        void this.postFiles();
        if (this.selectedPath) {
          void this.loadFile(this.selectedPath);
        }
      }),
    );
  }

  public async revealAndOpenByRelativePath(
    relativePath: string,
  ): Promise<void> {
    this.selectedPath = relativePath;
    this.logger?.info("Reveal/open requested", { relativePath });

    const panel = await this.ensurePanel();
    panel.reveal(vscode.ViewColumn.Active, true);
    this.logger?.info("Focused JSONL editor tab panel");

    await this.loadFile(relativePath);
  }

  public async revealPanel(): Promise<void> {
    const panel = await this.ensurePanel();
    panel.reveal(vscode.ViewColumn.Active, false);
    this.logger?.info("Revealed JSONL editor tab panel");
    await this.postFiles();
  }

  private async ensurePanel(): Promise<vscode.WebviewPanel> {
    if (this.panel) {
      return this.panel;
    }

    const panel = vscode.window.createWebviewPanel(
      "jsonlViewer.editor",
      "JSONL Viewer",
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
      },
    );

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };
    panel.webview.html = await this.getHtml(panel.webview);

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: unknown) =>
        this.handleWebviewMessage(message),
      ),
      panel.onDidDispose(() => {
        this.logger?.info("JSONL editor tab panel disposed");
        this.panel = undefined;
      }),
    );

    this.panel = panel;
    this.logger?.info("Created JSONL editor tab panel");
    await this.postFiles();
    return panel;
  }

  private async postFiles(): Promise<void> {
    if (!this.panel) {
      this.logger?.warn("postFiles called without active panel");
      return;
    }

    const files = this.discovery.getSnapshot().files.map((file) => ({
      relativePath: file.relativePath,
      mtimeMs: file.mtimeMs,
      size: file.size,
    }));

    await this.panel.webview.postMessage({
      type: "files",
      files,
      selectedPath: this.selectedPath,
    });

    this.logger?.info("Posted files to panel webview", {
      fileCount: files.length,
      selectedPath: this.selectedPath,
    });
  }

  private async loadFile(relativePath: string): Promise<void> {
    if (!this.panel) {
      this.logger?.warn("loadFile called without active panel", {
        relativePath,
      });
      return;
    }

    this.logger?.info("Loading file for panel webview", { relativePath });

    const entry = this.discovery.getByRelativePath(relativePath);
    if (!entry) {
      await this.panel.webview.postMessage({
        type: "fileError",
        path: relativePath,
        message: "File is no longer available.",
      });

      this.logger?.warn("Requested file missing from discovery index", {
        relativePath,
      });
      return;
    }

    try {
      const content = await fs.readFile(entry.uri.fsPath, "utf8");
      await this.panel.webview.postMessage({
        type: "fileContent",
        path: entry.relativePath,
        mtimeMs: entry.mtimeMs,
        text: content,
      });

      this.logger?.info("Posted file content to panel webview", {
        relativePath: entry.relativePath,
        size: content.length,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger?.error("Failed reading file for panel webview", {
        relativePath,
        message,
      });

      await this.panel.webview.postMessage({
        type: "fileError",
        path: entry.relativePath,
        message,
      });
    }
  }

  private async handleWebviewMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== "object") {
      return;
    }

    const typed = message as {
      type?: string;
      path?: string;
      line?: number;
      message?: string;
      meta?: unknown;
    };

    this.logger?.info("Panel webview message received", {
      type: typed.type,
      path: typed.path,
      line: typed.line,
      message: typed.message,
      meta: typed.meta,
    });

    switch (typed.type) {
      case "ready":
        await this.postFiles();
        if (this.selectedPath) {
          await this.loadFile(this.selectedPath);
        }
        break;
      case "refresh":
        await this.discovery.refresh();
        break;
      case "openTextFile":
        if (typed.path) {
          const entry = this.discovery.getByRelativePath(typed.path);
          if (entry) {
            const document = await vscode.workspace.openTextDocument(entry.uri);
            if (
              typeof typed.line === "number" &&
              Number.isFinite(typed.line) &&
              document.lineCount > 0
            ) {
              const clampedLine = Math.min(
                Math.max(Math.floor(typed.line) - 1, 0),
                document.lineCount - 1,
              );
              const position = new vscode.Position(clampedLine, 0);
              const range = new vscode.Range(position, position);
              const editor = await vscode.window.showTextDocument(document, {
                preview: true,
                selection: range,
              });
              editor.revealRange(
                range,
                vscode.TextEditorRevealType.InCenterIfOutsideViewport,
              );
            } else {
              await vscode.window.showTextDocument(document, {
                preview: true,
              });
            }
          }
        }
        break;
      case "clientLog":
        this.logger?.info("Panel client log", {
          message: typed.message,
          meta: typed.meta,
        });
        break;
      default:
        this.logger?.warn("Unhandled panel webview message", {
          type: typed.type,
          path: typed.path,
        });
        break;
    }
  }

  private async getHtml(webview: vscode.Webview): Promise<string> {
    if (!this.htmlTemplate) {
      const templateUri = vscode.Uri.joinPath(
        this.extensionUri,
        "media",
        "viewer.html",
      );
      this.htmlTemplate = await fs.readFile(templateUri.fsPath, "utf8");
    }

    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "viewer.css"),
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "viewer.js"),
    );

    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource}`,
      `script-src ${webview.cspSource}`,
      `font-src ${webview.cspSource}`,
    ].join("; ");

    return this.htmlTemplate
      .replace(/\{\{CSP\}\}/g, csp)
      .replace(/\{\{STYLE_URI\}\}/g, styleUri.toString())
      .replace(/\{\{SCRIPT_URI\}\}/g, scriptUri.toString());
  }

  public dispose(): void {
    this.panel?.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
