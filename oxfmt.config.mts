import { readdirSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'oxfmt'

export default defineConfig({
    tabWidth: 4,
    semi: false,
    singleQuote: true,
    printWidth: 140,
    arrowParens: 'avoid',
    singleAttributePerLine: true,
    sortPackageJson: false,
    sortImports: {
        newlinesBetween: false,
        groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index'], 'type', 'unknown'],
        // The path alias is bare (`utils/...`): what tells an internal import from a package is the folders of `src/`
        internalPattern: readdirSync(path.join(import.meta.dirname, 'src'), { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .map(entry => `${entry.name}/`),
    },
    overrides: [{ files: ['*.json', '*.yml'], options: { tabWidth: 2 } }],
    ignorePatterns: ['icals', 'package-lock.json', '*.md'],
})
