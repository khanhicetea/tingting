#!/usr/bin/env node
/**
 * Build (and optionally Apple-sign on macOS) the "TingTing Forward" iOS Shortcut.
 *
 * Output:
 *   - shortcuts/TingTing-Forward.unsigned.shortcut (binary plist)
 *   - shortcuts/TingTing-Forward.shortcut          (signed via `shortcuts sign --mode anyone` on macOS)
 *   - node/public/assets/TingTing-Forward.shortcut (copied for self-hosted fallback download)
 *
 * Usage:
 *   node shortcuts/build-shortcut.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// Deterministic UUIDs so rebuilds produce clean diffs
const UUIDS = {
  INPUT_TEXT: '11111111-1111-4111-8111-111111111101',
  GROUP_SETUP: '22222222-2222-4222-8222-222222222201',
  SETUP_DICT: '11111111-1111-4111-8111-111111111102',
  SETUP_URL: '11111111-1111-4111-8111-111111111103',
  SAVE_CONFIG: '11111111-1111-4111-8111-111111111104',
  LOAD_CONFIG: '11111111-1111-4111-8111-111111111105',
  CFG_DICT: '11111111-1111-4111-8111-111111111106',
  CFG_URL: '11111111-1111-4111-8111-111111111107',
  GROUP_HAS_CFG: '22222222-2222-4222-8222-222222222202',
  GROUP_HAS_INPUT: '22222222-2222-4222-8222-222222222203',
  CFG_KEY: '11111111-1111-4111-8111-111111111108',
  POST_WEBHOOK: '11111111-1111-4111-8111-111111111109',
};

const OBJ_REPLACEMENT = '\uFFFC';

function actionOutputRef(outputUUID, outputName) {
  return {
    OutputName: outputName,
    OutputUUID: outputUUID,
    Type: 'ActionOutput',
  };
}

function tokenAttachment(ref) {
  return {
    Value: ref,
    WFSerializationType: 'WFTextTokenAttachment',
  };
}

function tokenString(str, attachmentsByRange = {}) {
  return {
    Value: {
      attachmentsByRange,
      string: str,
    },
    WFSerializationType: 'WFTextTokenString',
  };
}

function tokenStringWithVar(prefix, ref, suffix = '') {
  return tokenString(`${prefix}${OBJ_REPLACEMENT}${suffix}`, {
    [`{${prefix.length}, 1}`]: ref,
  });
}

function dictTextItem(keyStr, valueToken) {
  return {
    WFItemType: 0,
    WFKey: tokenString(keyStr, {}),
    WFValue: valueToken,
  };
}

function dictionaryField(items) {
  return {
    Value: {
      WFDictionaryFieldValueItems: items,
    },
    WFSerializationType: 'WFDictionaryFieldValue',
  };
}

function conditionalVarInput(outputUUID, outputName) {
  return {
    Type: 'Variable',
    Variable: tokenAttachment(actionOutputRef(outputUUID, outputName)),
  };
}

function buildShortcutPlistObject() {
  const inputRef = actionOutputRef(UUIDS.INPUT_TEXT, 'Text');
  const setupDictRef = actionOutputRef(UUIDS.SETUP_DICT, 'Dictionary');
  const setupUrlRef = actionOutputRef(UUIDS.SETUP_URL, 'Dictionary Value');
  const loadCfgRef = actionOutputRef(UUIDS.LOAD_CONFIG, 'File');
  const cfgDictRef = actionOutputRef(UUIDS.CFG_DICT, 'Dictionary');
  const cfgUrlRef = actionOutputRef(UUIDS.CFG_URL, 'Dictionary Value');
  const cfgKeyRef = actionOutputRef(UUIDS.CFG_KEY, 'Dictionary Value');

  return {
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowClientVersion: '2605.0.5',
    WFWorkflowHasOutputFallback: false,
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowIcon: {
      WFWorkflowIconStartColor: 431817727, // Deep emerald/teal
      WFWorkflowIconGlyphNumber: 59511, // Bell / Notification glyph
    },
    WFWorkflowImportQuestions: [],
    WFWorkflowInputContentItemClasses: [
      'WFStringContentItem',
      'WFRichTextContentItem',
      'WFURLContentItem',
      'WFGenericFileContentItem',
    ],
    WFWorkflowNoInputBehavior: {
      Name: 'WFWorkflowNoInputBehaviorContinue',
      Parameters: {},
    },
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowTypes: ['NCWidget', 'WatchKit'],
    WFWorkflowActions: [
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.comment',
        WFWorkflowActionParameters: {
          WFCommentActionText:
            'TingTing Forward — Tự động cấu hình từ WebUI (shortcuts://run-shortcut) và chuyển tiếp thông báo App ngân hàng (iOS 27+) / SMS về POST /webhook/raw. Cấu hình được lưu tại iCloud Drive/Shortcuts/tingting-config.txt.',
        },
      },
      // 1. Coerce Shortcut Input (Notification / Message / URL scheme text) to plain Text
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.gettext',
        WFWorkflowActionParameters: {
          UUID: UUIDS.INPUT_TEXT,
          WFTextActionText: tokenString(OBJ_REPLACEMENT, {
            '{0, 1}': { Type: 'ExtensionInput' },
          }),
        },
      },
      // 2. If input contains "tingting_setup" -> Auto-Config mode
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_SETUP,
          WFCondition: 99, // contains
          WFConditionalActionString: 'tingting_setup',
          WFControlFlowMode: 0,
          WFInput: conditionalVarInput(UUIDS.INPUT_TEXT, 'Text'),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.detect.dictionary',
        WFWorkflowActionParameters: {
          UUID: UUIDS.SETUP_DICT,
          WFInput: tokenAttachment(inputRef),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.getvalueforkey',
        WFWorkflowActionParameters: {
          UUID: UUIDS.SETUP_URL,
          WFDictionaryKey: 'url',
          WFInput: tokenAttachment(setupDictRef),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.documentpicker.save',
        WFWorkflowActionParameters: {
          UUID: UUIDS.SAVE_CONFIG,
          WFAskWhereToSave: false,
          WFFileDestinationPath: 'tingting-config.txt',
          WFSaveFileOverwrite: true,
          WFInput: tokenAttachment(inputRef),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.notification',
        WFWorkflowActionParameters: {
          WFNotificationActionTitle: 'TingTing đã cấu hình xong!',
          WFNotificationActionBody: tokenStringWithVar('Webhook: ', setupUrlRef),
          WFNotificationActionSound: true,
        },
      },
      // 3. Otherwise -> Forward bank notification mode
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_SETUP,
          WFControlFlowMode: 1,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.documentpicker.open',
        WFWorkflowActionParameters: {
          UUID: UUIDS.LOAD_CONFIG,
          WFFileErrorIfNotFound: false,
          WFGetFilePath: 'tingting-config.txt',
          WFShowFilePicker: false,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.detect.dictionary',
        WFWorkflowActionParameters: {
          UUID: UUIDS.CFG_DICT,
          WFInput: tokenAttachment(loadCfgRef),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.getvalueforkey',
        WFWorkflowActionParameters: {
          UUID: UUIDS.CFG_URL,
          WFDictionaryKey: 'url',
          WFInput: tokenAttachment(cfgDictRef),
        },
      },
      // 3a. Check if config URL exists
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_HAS_CFG,
          WFCondition: 100, // has any value
          WFControlFlowMode: 0,
          WFInput: conditionalVarInput(UUIDS.CFG_URL, 'Dictionary Value'),
        },
      },
      // 3b. Check if notification input has any value
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_HAS_INPUT,
          WFCondition: 100, // has any value
          WFControlFlowMode: 0,
          WFInput: conditionalVarInput(UUIDS.INPUT_TEXT, 'Text'),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.getvalueforkey',
        WFWorkflowActionParameters: {
          UUID: UUIDS.CFG_KEY,
          WFDictionaryKey: 'api_key',
          WFInput: tokenAttachment(cfgDictRef),
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.downloadurl',
        WFWorkflowActionParameters: {
          UUID: UUIDS.POST_WEBHOOK,
          ShowHeaders: true,
          WFHTTPBodyType: 'JSON',
          WFHTTPMethod: 'POST',
          WFURL: tokenString(OBJ_REPLACEMENT, {
            '{0, 1}': cfgUrlRef,
          }),
          WFHTTPHeaders: dictionaryField([
            dictTextItem(
              'X-Api-Key',
              tokenString(OBJ_REPLACEMENT, { '{0, 1}': cfgKeyRef }),
            ),
          ]),
          WFJSONValues: dictionaryField([
            dictTextItem(
              'raw',
              tokenString(OBJ_REPLACEMENT, { '{0, 1}': inputRef }),
            ),
          ]),
        },
      },
      // 3b-else. Ran manually without input -> show ready notice
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_HAS_INPUT,
          WFControlFlowMode: 1,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.notification',
        WFWorkflowActionParameters: {
          WFNotificationActionTitle: 'TingTing Forward đã sẵn sàng',
          WFNotificationActionBody: tokenStringWithVar(
            'Đang kết nối: ',
            cfgUrlRef,
            '. Hãy gắn phím tắt này vào Tự động hóa Thông báo (iOS 27+).',
          ),
          WFNotificationActionSound: false,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_HAS_INPUT,
          WFControlFlowMode: 2,
        },
      },
      // 3a-else. Missing config -> remind user to click Auto-Config on WebUI
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_HAS_CFG,
          WFControlFlowMode: 1,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.notification',
        WFWorkflowActionParameters: {
          WFNotificationActionTitle: 'TingTing chưa được cấu hình',
          WFNotificationActionBody:
            'Mở TingTing WebUI trên iPhone → Cài đặt → bấm "Tự động cấu hình Shortcut".',
          WFNotificationActionSound: true,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_HAS_CFG,
          WFControlFlowMode: 2,
        },
      },
      // End outer If
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.conditional',
        WFWorkflowActionParameters: {
          GroupingIdentifier: UUIDS.GROUP_SETUP,
          WFControlFlowMode: 2,
        },
      },
    ],
  };
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function serializePlistValue(val, indent = '') {
  const nextIndent = `${indent}  `;
  if (val === null || val === undefined) {
    return `${indent}<string></string>`;
  }
  if (typeof val === 'boolean') {
    return `${indent}<${val ? 'true' : 'false'}/>`;
  }
  if (typeof val === 'number') {
    return Number.isInteger(val)
      ? `${indent}<integer>${val}</integer>`
      : `${indent}<real>${val}</real>`;
  }
  if (typeof val === 'string') {
    return `${indent}<string>${escapeXml(val)}</string>`;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return `${indent}<array/>`;
    const items = val.map((item) => serializePlistValue(item, nextIndent)).join('\n');
    return `${indent}<array>\n${items}\n${indent}</array>`;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val);
    if (entries.length === 0) return `${indent}<dict/>`;
    const body = entries
      .map(
        ([k, v]) =>
          `${nextIndent}<key>${escapeXml(k)}</key>\n${serializePlistValue(v, nextIndent)}`,
      )
      .join('\n');
    return `${indent}<dict>\n${body}\n${indent}</dict>`;
  }
  throw new Error(`Unsupported plist type: ${typeof val}`);
}

function buildPlistXml(obj) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    serializePlistValue(obj, ''),
    '</plist>',
    '',
  ].join('\n');
}

function main() {
  const xmlPath = path.join(__dirname, 'TingTing-Forward.plist');
  const unsignedPath = path.join(__dirname, 'TingTing-Forward.unsigned.shortcut');
  const signedPath = path.join(__dirname, 'TingTing-Forward.shortcut');
  const webAssetPath = path.join(REPO_ROOT, 'node', 'public', 'assets', 'TingTing-Forward.shortcut');

  const plistObj = buildShortcutPlistObject();
  const xml = buildPlistXml(plistObj);
  fs.writeFileSync(xmlPath, xml, 'utf8');
  console.log(`Wrote XML plist: ${path.relative(REPO_ROOT, xmlPath)}`);

  if (process.platform !== 'darwin') {
    console.log('Non-macOS environment detected: skipping plutil binary conversion & Apple signing.');
    return;
  }

  execFileSync('plutil', ['-lint', xmlPath], { stdio: 'inherit' });
  execFileSync('plutil', ['-convert', 'binary1', '-o', unsignedPath, xmlPath], { stdio: 'inherit' });
  console.log(`Converted binary plist: ${path.relative(REPO_ROOT, unsignedPath)}`);

  try {
    execFileSync(
      'shortcuts',
      ['sign', '--mode', 'anyone', '--input', unsignedPath, '--output', signedPath],
      { stdio: 'inherit' },
    );
    fs.chmodSync(signedPath, 0o644);
    fs.mkdirSync(path.dirname(webAssetPath), { recursive: true });
    fs.copyFileSync(signedPath, webAssetPath);
    fs.chmodSync(webAssetPath, 0o644);
    fs.rmSync(unsignedPath, { force: true });
    console.log(`Signed shortcut: ${path.relative(REPO_ROOT, signedPath)}`);
    console.log(`Copied to WebUI assets: ${path.relative(REPO_ROOT, webAssetPath)}`);
  } catch (err) {
    console.error('Failed to sign shortcut via `shortcuts sign --mode anyone`:', err.message);
    process.exitCode = 1;
  }
}

main();
