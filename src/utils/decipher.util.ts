/**
 * Decipher data from API
 * {@link https://www.ffhandball.fr/wp-content/plugins/smartfire-blocks-project-library/build/static/js/shared/utils.ts}
 * @param strBase64 strBase64
 * @param key key
 * @returns Deciphered data
 */
// eslint-disable-next-line typescript/no-unnecessary-type-parameters -- The caller names the shape of the deciphered JSON
export default function decipher<T = Record<string, unknown>>(strBase64: string, key: string): T {
    const str = Buffer.from(strBase64, 'base64').toString()
    let result = ''
    const keyLen = key.length

    for (let i = 0; i < str.length; i++) {
        // eslint-disable-next-line unicorn/prefer-code-point -- The cipher works on UTF-16 code units, as the FFHB site does
        result += String.fromCharCode(str.charCodeAt(i) ^ key.charCodeAt(i % keyLen))
    }

    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- The FFHB API is trusted for the shape the caller names
    return JSON.parse(result) as T
}
