import * as vscode from "vscode";

export interface JsonlFileEntry {
  uri: vscode.Uri;
  relativePath: string;
  mtimeMs: number;
  size: number;
  logCount: number;
}

export interface DiscoverySnapshot {
  files: JsonlFileEntry[];
  generatedAt: number;
}
