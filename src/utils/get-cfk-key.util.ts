import { JSDOM } from 'jsdom'

/**
 * Get CFK key to decipher
 * @returns CFK key
 */
export default async function getCfkKey(): Promise<string> {
    const res = await fetch('https://www.ffhandball.fr/', { method: 'GET' })

    const text = await res.text()

    const { document } = new JSDOM(text).window
    const key = document.body.dataset.cfk
    if (!key) {
        throw new Error('No CFK key found on ffhandball.fr')
    }
    return key
}
