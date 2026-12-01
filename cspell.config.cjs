/**
 * {@link https://cspell.org/configuration/document-settings/} Documentation
 * @type {import('cspell').Settings}
 */
module.exports = {
    version: '0.2',
    language: 'en,fr',
    import: ['@cspell/dict-fr-fr/cspell-ext.json'],
    ignorePaths: ['settings.json', '*.gitignore', '**/.husky/**', '**/.devcontainer/**', '.git/**', 'oxlint.config.mts'],
    ignoreWords: [],
    words: [
        'cspell',
        'bulma',
        'devcontainer',
        'ffhb',
        'camelcase',
        'ffhandball',
        'equipe',
        'caumes',
        'Kirian',
        'ical',
        'icals',
        'smartfire',
        'journees',
        'journee',
        'numero',
        'equipement',
        'plusplus',
        'gitmojis',
        'airbnb',
        'paypal',
        'lintstagedrc',
        'oxlint',
        'oxfmt',
        'tsgolint',
    ],
}
