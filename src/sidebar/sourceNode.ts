/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { ThemeIcon, TreeItem, TreeItemCollapsibleState } from "vscode";
import { Controller } from "../core/controller";
import { BookmarkNodeKind } from "./nodes";

export const MANUAL_BOOKMARK_SOURCE = "manual";

export class SourceNode extends TreeItem {

    constructor(
        public readonly sourceId: string,
        public readonly controllers: Controller[],
        public readonly collapsibleState: TreeItemCollapsibleState,
        public readonly kind: BookmarkNodeKind
    ) {
        super(sourceId === MANUAL_BOOKMARK_SOURCE ? "Manual" : sourceId, collapsibleState);

        this.description = sourceId === MANUAL_BOOKMARK_SOURCE ? undefined : "source";
        this.iconPath = sourceId === MANUAL_BOOKMARK_SOURCE ? new ThemeIcon("bookmark") : new ThemeIcon("symbol-event");
        this.contextValue = "BookmarkNodeSource";
    }
}
