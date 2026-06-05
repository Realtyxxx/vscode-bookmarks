/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from "assert";
import { Uri } from "vscode";
import { createFile } from "../../core/file";
import { __testables } from "../../storage/workspaceState";

suite("Workspace State Project Bookmarks Suite", () => {
    test("creates a subdirectory save target from bookmark source directories", () => {
        const workspaceUri = Uri.file("/workspace/root");
        const sourceUris = [
            Uri.file(
                "/workspace/root/packages/pkg-a/.vscode/bookmarks.d/agent.json",
            ),
        ];
        const bookmarkFiles: Uri[] = [];
        const savedFiles = [createFile("packages/pkg-a/src/index.ts")];

        const targets = __testables.buildProjectBookmarkTargets(
            workspaceUri,
            bookmarkFiles,
            sourceUris,
        );
        const groupedFiles = __testables.groupFilesByProjectBookmarkTarget(
            targets,
            savedFiles,
        );

        const packageTarget = targets.find(
            (target) => target.relativePrefix === "packages/pkg-a",
        );

        assert.ok(packageTarget);
        assert.equal(
            packageTarget.uri.toString(),
            Uri.file(
                "/workspace/root/packages/pkg-a/.vscode/bookmarks.json",
            ).toString(),
        );
        assert.deepEqual(
            groupedFiles
                .get(packageTarget.uri.toString())
                ?.map((file) => file.path),
            ["packages/pkg-a/src/index.ts"],
        );
        assert.deepEqual(
            __testables
                .cloneFilesForProjectBookmarkTarget(
                    groupedFiles.get(packageTarget.uri.toString()) ?? [],
                    packageTarget,
                )
                .map((file) => file.path),
            ["src/index.ts"],
        );
    });
});
