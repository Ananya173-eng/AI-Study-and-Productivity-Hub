'use strict';

const fs = require('fs');
const path = require('path');

const PATCH_MARKER = '// PATCHED_ONEDRIVE_EINVAL';

const TARGET_VARIANTS = [
  {
    file: path.join('node_modules', 'next', 'dist', 'lib', 'recursive-delete.js'),
    readlinkExpr: '_fs.promises.readlink',
    statExpr: '_fs.promises.stat',
    isAbsoluteExpr: '(0, _path.isAbsolute)',
    joinExpr: '(0, _path.join)',
    dirnameExpr: '(0, _path.dirname)',
    isErrorExpr: '(0, _iserror.default)',
  },
  {
    file: path.join('node_modules', 'next', 'dist', 'esm', 'lib', 'recursive-delete.js'),
    readlinkExpr: 'promises.readlink',
    statExpr: 'promises.stat',
    isAbsoluteExpr: 'isAbsolute',
    joinExpr: 'join',
    dirnameExpr: 'dirname',
    isErrorExpr: 'isError',
  },
];

/**
 * Builds the original and patched symlink-handling snippets for a Next.js recursive-delete module.
 */
function buildSnippets(v) {
  const original = [
    '        let isDirectory = part.isDirectory();',
    '        const isSymlink = part.isSymbolicLink();',
    '        if (isSymlink) {',
    `            const linkPath = await ${v.readlinkExpr}(absolutePath);`,
    '            try {',
    `                const stats = await ${v.statExpr}(${v.isAbsoluteExpr}(linkPath) ? linkPath : ${v.joinExpr}(${v.dirnameExpr}(absolutePath), linkPath));`,
    '                isDirectory = stats.isDirectory();',
    '            } catch  {}',
    '        }',
  ].join('\n');

  const patched = [
    `        ${PATCH_MARKER}`,
    '        let isDirectory = part.isDirectory();',
    '        let isSymlink = part.isSymbolicLink();',
    '        if (isSymlink) {',
    '            let linkPath;',
    '            try {',
    `                linkPath = await ${v.readlinkExpr}(absolutePath);`,
    '            } catch (e) {',
    `                if (${v.isErrorExpr}(e) && (e.code === 'EINVAL' || e.code === 'UNKNOWN')) {`,
    '                    // Windows OneDrive cloud reparse points are not symlinks; treat as regular entry.',
    '                    isSymlink = false;',
    '                    try {',
    `                        isDirectory = (await ${v.statExpr}(absolutePath)).isDirectory();`,
    '                    } catch  {}',
    `                } else if (${v.isErrorExpr}(e) && e.code === 'ENOENT') {`,
    '                    return;',
    '                } else {',
    '                    throw e;',
    '                }',
    '            }',
    '            if (isSymlink) {',
    '                try {',
    `                    const stats = await ${v.statExpr}(${v.isAbsoluteExpr}(linkPath) ? linkPath : ${v.joinExpr}(${v.dirnameExpr}(absolutePath), linkPath));`,
    '                    isDirectory = stats.isDirectory();',
    '                } catch  {}',
    '            }',
    '        }',
  ].join('\n');

  return { original, patched };
}

/**
 * Applies the OneDrive EINVAL readlink fix to a single Next.js recursive-delete file if needed.
 */
function patchVariant(rootDir, variant) {
  const fullPath = path.join(rootDir, variant.file);
  if (!fs.existsSync(fullPath)) {
    return;
  }

  const raw = fs.readFileSync(fullPath, 'utf8');
  if (raw.includes(PATCH_MARKER)) {
    return;
  }

  const normalized = raw.replace(/\r\n/g, '\n');
  const { original, patched } = buildSnippets(variant);
  if (!normalized.includes(original)) {
    return;
  }

  fs.writeFileSync(fullPath, normalized.replace(original, patched), 'utf8');
}

function main() {
  if (process.platform !== 'win32') {
    return;
  }

  const rootDir = path.resolve(__dirname, '..');
  for (const variant of TARGET_VARIANTS) {
    patchVariant(rootDir, variant);
  }
}

main();
