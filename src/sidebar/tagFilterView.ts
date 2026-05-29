/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { Controller } from "../core/controller";
import { BookmarksExplorer } from "./bookmarkProvider";
import {
    getSidebarDisabledSources,
    getSidebarDisabledSourceTags,
    setSidebarDisabledStates,
    collectSourceFilesAndTags,
    hasActiveSidebarTagFilter
} from "./tagFilter";
import { Bookmark } from "../core/bookmark";
import { File } from "../core/file";
import * as path from "path";

export type TagsSidebarNode = SourceFileNode | ToggleAllTagsNode | TagNode | BookmarkDetailNode;

export class ToggleAllTagsNode extends vscode.TreeItem {
    public readonly kind = "toggleAllTags";
    constructor(
        public readonly sourceFile: string,
        isChecked: boolean
    ) {
        const label = vscode.l10n.t("[Select All / Deselect All]");
        super(label, vscode.TreeItemCollapsibleState.None);
        this.contextValue = "BookmarkToggleAllTagsNode";
        this.checkboxState = isChecked ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
        this.iconPath = new vscode.ThemeIcon("check-all");
    }
}

export class SourceFileNode extends vscode.TreeItem {
    public readonly kind = "sourceFile";
    constructor(
        public readonly sourceFile: string,
        isChecked: boolean
    ) {
        super(sourceFile, vscode.TreeItemCollapsibleState.Expanded);
        this.contextValue = "BookmarkSourceFileNode";
        this.checkboxState = isChecked ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;

        if (sourceFile === ".vscode/bookmarks.json") {
            this.iconPath = new vscode.ThemeIcon("bookmark");
        } else {
            this.iconPath = new vscode.ThemeIcon("file-json");
        }
    }
}

export class TagNode extends vscode.TreeItem {
    public readonly kind = "tag";
    constructor(
        public readonly sourceFile: string,
        public readonly tag: string,
        isChecked: boolean
    ) {
        super(tag, vscode.TreeItemCollapsibleState.Collapsed);
        this.contextValue = "BookmarkTagNode";
        this.checkboxState = isChecked ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
        this.iconPath = new vscode.ThemeIcon("tag");
    }
}

export class BookmarkDetailNode extends vscode.TreeItem {
    public readonly kind = "bookmarkDetail";
    constructor(
        public readonly file: File,
        public readonly bookmark: Bookmark,
        public readonly controller: Controller
    ) {
        const fileBasename = path.basename(file.path);
        const label = bookmark.label || fileBasename;
        super(label, vscode.TreeItemCollapsibleState.None);

        this.contextValue = "BookmarkDetailNode";
        this.description = `(Ln ${bookmark.line + 1}, Col ${bookmark.column + 1})`;
        this.tooltip = file.path;
        this.iconPath = new vscode.ThemeIcon("bookmark");

        let fileUri: vscode.Uri;
        if (file.uri) {
            fileUri = file.uri;
        } else if (controller.workspaceFolder) {
            fileUri = vscode.Uri.joinPath(controller.workspaceFolder.uri, file.path);
        } else {
            fileUri = vscode.Uri.file(file.path);
        }

        this.command = {
            command: "_bookmarks.jumpTo",
            title: "",
            arguments: [ file.path, bookmark.line + 1, bookmark.column + 1, fileUri ]
        };
    }
}

export class TagsProvider implements vscode.TreeDataProvider<TagsSidebarNode> {
    private _onDidChangeTreeData: vscode.EventEmitter<TagsSidebarNode | void> = new vscode.EventEmitter<TagsSidebarNode | void>();
    public readonly onDidChangeTreeData: vscode.Event<TagsSidebarNode | void> = this._onDidChangeTreeData.event;

    constructor(private controllers: Controller[]) {
        this.registerControllerListeners(controllers);
    }

    public updateControllers(controllers: Controller[]): void {
        this.controllers = controllers;
        this.registerControllerListeners(controllers);
        this.refresh();
    }

    private registerControllerListeners(controllers: Controller[]): void {
        for (const controller of controllers) {
            controller.onDidAddBookmark(() => this.refresh());
            controller.onDidRemoveBookmark(() => this.refresh());
            controller.onDidClearBookmarks(() => this.refresh());
            controller.onDidUpdateBookmark(() => this.refresh());
        }
    }

    public refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    public getTreeItem(element: TagsSidebarNode): vscode.TreeItem {
        return element;
    }

    public getChildren(element?: TagsSidebarNode): Thenable<TagsSidebarNode[]> {
        const sourceGroups = collectSourceFilesAndTags(this.controllers);

        if (element) {
            if (element.kind === "sourceFile") {
                const tagMap = sourceGroups.get(element.sourceFile);
                if (!tagMap || tagMap.size === 0) {
                    return Promise.resolve([]);
                }
                const activeTags = getSidebarDisabledSourceTags();
                
                const hasAnyChecked = Array.from(tagMap.keys()).some(tag => {
                    const key = `${element.sourceFile}::${tag}`;
                    return !activeTags.includes(key);
                });

                const nodes: TagsSidebarNode[] = [
                    new ToggleAllTagsNode(element.sourceFile, hasAnyChecked)
                ];

                const tagNodes: TagNode[] = [];
                for (const tag of tagMap.keys()) {
                    const key = `${element.sourceFile}::${tag}`;
                    const isChecked = !activeTags.includes(key);
                    tagNodes.push(new TagNode(element.sourceFile, tag, isChecked));
                }
                tagNodes.sort((a, b) => a.tag.localeCompare(b.tag));
                return Promise.resolve(nodes.concat(tagNodes));
            }

            if (element.kind === "tag") {
                const tagMap = sourceGroups.get(element.sourceFile);
                if (!tagMap) {
                    return Promise.resolve([]);
                }
                const items = tagMap.get(element.tag);
                if (!items) {
                    return Promise.resolve([]);
                }
                const detailNodes = items.map(item => new BookmarkDetailNode(item.file, item.bookmark, item.controller));
                // Sort by file path, then line number
                detailNodes.sort((a, b) => {
                    if (a.file.path !== b.file.path) {
                        return a.file.path.localeCompare(b.file.path);
                    }
                    return a.bookmark.line - b.bookmark.line;
                });
                return Promise.resolve(detailNodes);
            }

            return Promise.resolve([]);
        }

        // ROOT
        if (sourceGroups.size === 0) {
            return Promise.resolve([]);
        }

        const disabledSources = getSidebarDisabledSources();
        const sourceNodes: SourceFileNode[] = [];

        for (const sourceFile of sourceGroups.keys()) {
            const isChecked = !disabledSources.includes(sourceFile);
            sourceNodes.push(new SourceFileNode(sourceFile, isChecked));
        }

        // Sort: .vscode/bookmarks.json first, then alphabetical
        sourceNodes.sort((a, b) => {
            if (a.sourceFile === ".vscode/bookmarks.json") { return -1; }
            if (b.sourceFile === ".vscode/bookmarks.json") { return 1; }
            return a.sourceFile.localeCompare(b.sourceFile);
        });

        return Promise.resolve(sourceNodes);
    }
}

export class BookmarksTagsExplorer {
    private treeDataProvider: TagsProvider;
    private treeView: vscode.TreeView<TagsSidebarNode>;

    constructor(
        controllers: Controller[],
        bookmarkExplorer: BookmarksExplorer,
        onFilterChanged: () => void
    ) {
        this.treeDataProvider = new TagsProvider(controllers);
        this.treeView = vscode.window.createTreeView("bookmarksTags", {
            treeDataProvider: this.treeDataProvider,
            showCollapseAll: true,
            manageCheckboxStateManually: true
        });

        this.treeView.onDidChangeCheckboxState(async (e) => {
            let changed = false;
            const disabledSources = getSidebarDisabledSources();
            const disabledSourceTags = getSidebarDisabledSourceTags();

            for (const [node, state] of e.items) {
                if (node.kind === "sourceFile") {
                    const sourceFile = node.sourceFile;
                    if (state === vscode.TreeItemCheckboxState.Checked) {
                        const idx = disabledSources.indexOf(sourceFile);
                        if (idx !== -1) {
                            disabledSources.splice(idx, 1);
                            changed = true;
                        }
                    } else if (state === vscode.TreeItemCheckboxState.Unchecked) {
                        if (!disabledSources.includes(sourceFile)) {
                            disabledSources.push(sourceFile);
                            changed = true;
                        }
                    }
                } else if (node.kind === "toggleAllTags") {
                    const sourceFile = node.sourceFile;
                    const sourceGroups = collectSourceFilesAndTags(controllers);
                    const tagMap = sourceGroups.get(sourceFile);
                    if (tagMap) {
                        for (const tag of tagMap.keys()) {
                            const key = `${sourceFile}::${tag}`;
                            if (state === vscode.TreeItemCheckboxState.Checked) {
                                const idx = disabledSourceTags.indexOf(key);
                                if (idx !== -1) {
                                    disabledSourceTags.splice(idx, 1);
                                    changed = true;
                                }
                            } else if (state === vscode.TreeItemCheckboxState.Unchecked) {
                                if (!disabledSourceTags.includes(key)) {
                                    disabledSourceTags.push(key);
                                    changed = true;
                                }
                            }
                        }
                    }
                } else if (node.kind === "tag") {
                    const key = `${node.sourceFile}::${node.tag}`;
                    if (state === vscode.TreeItemCheckboxState.Checked) {
                        const idx = disabledSourceTags.indexOf(key);
                        if (idx !== -1) {
                            disabledSourceTags.splice(idx, 1);
                            changed = true;
                        }
                    } else if (state === vscode.TreeItemCheckboxState.Unchecked) {
                        if (!disabledSourceTags.includes(key)) {
                            disabledSourceTags.push(key);
                            changed = true;
                        }
                    }
                }
            }

            if (changed) {
                await setSidebarDisabledStates(disabledSources, disabledSourceTags);
                await vscode.commands.executeCommand("setContext", "bookmarks.hasTagFilter", hasActiveSidebarTagFilter());
                bookmarkExplorer.getProvider().refresh();
                bookmarkExplorer.updateBadge();
                this.treeDataProvider.refresh();
                onFilterChanged();
            }
        });
    }

    public getProvider(): TagsProvider {
        return this.treeDataProvider;
    }

    public updateControllers(controllers: Controller[]): void {
        this.treeDataProvider.updateControllers(controllers);
    }
}
