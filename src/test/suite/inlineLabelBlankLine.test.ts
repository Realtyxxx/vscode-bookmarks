/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { planInlineLabelBlankLineInsertions } from '../../commands/inlineLabelBlankLine';

suite('Inline Label Blank Line Suite', () => {
    test('inserts a real blank line above the first line and moves bookmark target down', () => {
        const plans = planInlineLabelBlankLineInsertions([ 'const value = 1;' ], [ 0 ]);

        assert.deepEqual(plans, [
            {
                originalLine: 0,
                insertionLine: 0,
                targetLine: 1,
                inserted: true
            }
        ]);
    });

    test('does not insert another blank line when the previous line is already blank', () => {
        const plans = planInlineLabelBlankLineInsertions([ '', 'const value = 1;' ], [ 1 ]);

        assert.deepEqual(plans, [
            {
                originalLine: 1,
                insertionLine: 1,
                targetLine: 1,
                inserted: false
            }
        ]);
    });

    test('accounts for earlier insertions when several bookmark targets are selected', () => {
        const plans = planInlineLabelBlankLineInsertions([ 'alpha();', 'beta();', 'gamma();' ], [ 2, 0 ]);

        assert.deepEqual(plans, [
            {
                originalLine: 0,
                insertionLine: 0,
                targetLine: 1,
                inserted: true
            },
            {
                originalLine: 2,
                insertionLine: 2,
                targetLine: 4,
                inserted: true
            }
        ]);
    });
});
