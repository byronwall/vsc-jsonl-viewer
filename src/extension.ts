import * as vscode from "vscode";
import { JsonlBrowserViewProvider } from "./browserView";
import { JsonlDiscoveryService } from "./discovery";
import { JsonlLogger } from "./logging";
import { RecentLogItem, RecentLogsTreeProvider } from "./tree";

export async function activate(
  context: vscode.ExtensionContext,
): Promise<void> {
  const logger = new JsonlLogger();
  context.subscriptions.push(logger);

  logger.info("Extension activation started", {
    workspaceFolders:
      vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ??
      [],
  });

  let discovery: JsonlDiscoveryService | undefined;
  let recentLogsProvider: vscode.TreeDataProvider<vscode.TreeItem> =
    new PlaceholderRecentLogsTreeProvider();
  let browserProvider: JsonlBrowserViewProvider | undefined;

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];

  const getConfiguredExtensions = (): string[] => {
    const configured = vscode.workspace
      .getConfiguration("jsonlViewer")
      .get<string[]>("extensions", [".jsonl", ".ndjson"]);
    logger.info("Loaded configured extensions", { configured });
    return Array.isArray(configured) ? configured : [".jsonl", ".ndjson"];
  };

  const getMaxRecent = (): number => {
    const value = vscode.workspace
      .getConfiguration("jsonlViewer")
      .get<number>("maxRecent", 60);
    logger.info("Loaded maxRecent configuration", { value });
    return Number.isFinite(value) ? Math.max(5, value) : 60;
  };

  if (!workspaceFolder) {
    logger.warn("No workspace folder open; using placeholder providers");
  } else {
    try {
      logger.info("Initializing workspace services", {
        workspaceFolder: workspaceFolder.uri.fsPath,
      });
      discovery = new JsonlDiscoveryService(
        workspaceFolder.uri,
        getConfiguredExtensions,
        logger,
      );
      await discovery.start();

      const treeProvider = new RecentLogsTreeProvider(
        discovery,
        getMaxRecent,
        logger,
      );
      browserProvider = new JsonlBrowserViewProvider(
        context.extensionUri,
        discovery,
        logger,
      );

      context.subscriptions.push(discovery, treeProvider, browserProvider);
      recentLogsProvider = treeProvider;
      logger.info("Workspace services initialized successfully");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Workspace initialization failed", { message });
      vscode.window.showErrorMessage(
        `JSONL Workspace Viewer failed to initialize: ${message}. Check Output → JSONL Workspace Viewer.`,
      );
    }
  }

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider(
      "jsonlViewer.recentLogs",
      recentLogsProvider,
    ),
    vscode.commands.registerCommand("jsonlViewer.refresh", async () => {
      logger.info("Command invoked: jsonlViewer.refresh");
      if (!discovery) {
        logger.warn("Refresh ignored because discovery is unavailable");
        logger.show(true);
        vscode.window.showWarningMessage(
          "JSONL Viewer refresh requires an open workspace folder. Open the target repo folder and try again.",
        );
        return;
      }
      await discovery.refresh();
      if (recentLogsProvider instanceof RecentLogsTreeProvider) {
        recentLogsProvider.refresh();
      }
    }),
    vscode.commands.registerCommand("jsonlViewer.revealBrowser", async () => {
      logger.info("Command invoked: jsonlViewer.revealBrowser");
      if (!browserProvider) {
        vscode.window.showWarningMessage(
          "JSONL Viewer is not initialized. Open the target workspace folder and refresh.",
        );
        return;
      }
      await browserProvider.revealPanel();
    }),
    vscode.commands.registerCommand("jsonlViewer.showOutput", () => {
      logger.info("Command invoked: jsonlViewer.showOutput");
      logger.show();
    }),
    vscode.commands.registerCommand(
      "jsonlViewer.openLog",
      async (target?: RecentLogItem | vscode.Uri | string) => {
        logger.info("Command invoked: jsonlViewer.openLog", {
          targetType: typeof target,
        });
        if (!discovery || !browserProvider) {
          logger.warn("Open log ignored because services are unavailable");
          logger.show(true);
          vscode.window.showWarningMessage(
            "JSONL Viewer is not initialized. Open the target workspace folder and refresh.",
          );
          return;
        }
        const relativePath = await resolveRelativePath(target, discovery);
        if (!relativePath) {
          logger.warn("No relative path resolved for target", { target });
          return;
        }
        await browserProvider.revealAndOpenByRelativePath(relativePath);
      },
    ),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      logger.info("Configuration change observed", {
        affectsExtensions: event.affectsConfiguration("jsonlViewer.extensions"),
        affectsMaxRecent: event.affectsConfiguration("jsonlViewer.maxRecent"),
      });
      if (!discovery) {
        return;
      }
      if (event.affectsConfiguration("jsonlViewer.extensions")) {
        await discovery.refresh();
      }
      if (
        event.affectsConfiguration("jsonlViewer.maxRecent") &&
        recentLogsProvider instanceof RecentLogsTreeProvider
      ) {
        recentLogsProvider.refresh();
      }
    }),
  );

  logger.info("Extension activation completed");
}

async function resolveRelativePath(
  target: RecentLogItem | vscode.Uri | string | undefined,
  discovery: JsonlDiscoveryService,
): Promise<string | undefined> {
  if (!target) {
    return undefined;
  }

  if (typeof target === "string") {
    return target;
  }

  if (target instanceof vscode.Uri) {
    return discovery.resolveRelativePath(target);
  }

  return target.relativePath;
}

export function deactivate(): void {
  // no-op
}

class PlaceholderRecentLogsTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly item = new vscode.TreeItem(
    "Open a workspace folder to load JSONL files.",
    vscode.TreeItemCollapsibleState.None,
  );

  public getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  public getChildren(): vscode.ProviderResult<vscode.TreeItem[]> {
    this.item.iconPath = new vscode.ThemeIcon("info");
    this.item.description = "No workspace";
    return [this.item];
  }
}
