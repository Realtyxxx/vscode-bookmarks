/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { l10n, Position, Selection, TextEditor, window } from "vscode";

export interface InlineLabelBlankLineInsertionPlan {
    originalLine: number;
    insertionLine: number;
    targetLine: number;
    inserted: boolean;
}

export function planInlineLabelBlankLineInsertions(
    lines: readonly string[],
    selectedLines: readonly number[],
): InlineLabelBlankLineInsertionPlan[] {
    const uniqueSelectedLines = Array.from(new Set(selectedLines))
        .filter(line => Number.isInteger(line) && line >= 0 && line < lines.length)
        .sort((a, b) => a - b);

    const insertionLines = uniqueSelectedLines.filter(line => line === 0 || lines[ line - 1 ].trim() !== "");

    return uniqueSelectedLines.map(originalLine => {
        const insertionsBefore = insertionLines.filter(insertionLine => insertionLine < originalLine).length;
        const inserted = insertionLines.includes(originalLine);

        return {
            originalLine,
            insertionLine: originalLine,
            targetLine: originalLine + insertionsBefore + (inserted ? 1 : 0),
            inserted
        };
    });
}

export async function insertBlankLinesAboveInlineLabelTargets(
    editor: TextEditor,
    selections: readonly Selection[],
): Promise<Selection[]> {
    const lines = Array.from({ length: editor.document.lineCount }, (_, index) => editor.document.lineAt(index).text);
    const plans = planInlineLabelBlankLineInsertions(lines, selections.map(selection => selection.active.line));
    const plansByOriginalLine = new Map(plans.map(plan => [ plan.originalLine, plan ]));
    const insertions = plans.filter(plan => plan.inserted);

    if (insertions.length > 0) {
        const applied = await editor.edit(editBuilder => {
            insertions.forEach(insertion => {
                editBuilder.insert(new Position(insertion.insertionLine, 0), "\n");
            });
        });

        if (!applied) {
            window.showWarningMessage(l10n.t("Unable to insert a blank line above the labeled bookmark target."));
            return [ ...selections ];
        }
    }

    return selections.map(selection => {
        const plan = plansByOriginalLine.get(selection.active.line);
        if (!plan) {
            return selection;
        }

        const lineDelta = plan.targetLine - selection.active.line;
        return new Selection(
            selection.anchor.translate(lineDelta),
            selection.active.translate(lineDelta),
        );
    });
}
