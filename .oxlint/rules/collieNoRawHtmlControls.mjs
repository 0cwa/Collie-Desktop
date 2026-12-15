// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { ESLintUtils } from '@typescript-eslint/utils';

const FORBIDDEN_ELEMENTS = new Set(['button', 'input', 'select', 'ul', 'li']);
const COLLIE_UI_FILE_RE = /(?:^|[/\\])ts[/\\]components[/\\](?:collie[/\\]|Collie[^/\\]*\.tsx$)/;

export const collieNoRawHtmlControls = ESLintUtils.RuleCreator.withoutDocs({
  name: 'collie-no-raw-html-controls',
  meta: {
    type: 'problem',
    messages: {
      useAxoPrimitive:
        'Use Axo primitives (AxoButton, AxoCheckbox, AxoSelect, AxoList, etc.) instead of raw <{{name}}> in Collie UI components.',
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (!COLLIE_UI_FILE_RE.test(filename)) {
      return {};
    }

    return {
      JSXOpeningElement(node) {
        if (
          node.name.type === 'JSXIdentifier' &&
          FORBIDDEN_ELEMENTS.has(node.name.name)
        ) {
          context.report({
            node: node.name,
            messageId: 'useAxoPrimitive',
            data: { name: node.name.name },
          });
        }
      },
    };
  },
});
