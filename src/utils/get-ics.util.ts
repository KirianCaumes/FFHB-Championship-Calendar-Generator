import { existsSync } from 'fs'
import { mkdir, stat, readFile, writeFile } from 'fs/promises'
import ical from 'ical-generator'
import { JSDOM } from 'jsdom'
import decipher from 'utils/decipher.util'
import getCfkKey from 'utils/get-cfk-key.util'
import type { ICalCalendarData, ICalEventData } from 'ical-generator'
import type { FfhbApiAddressResult, FfhbApiCompetitionListResult, FfhbApiJourneesResult } from 'interfaces/ffhb-api-result.interface'

const ICALS_FOLDER = './icals'

/**
 * Request from FFHB website or API
 * @param config config
 * @param config.url Url to fetch
 * @param config.params Query params added to the url
 * @param config.method HTTP method
 * @returns Raw response text, ciphered for the API
 */
const request = async (config: {
    /** Url */
    url: string
    /** Params */
    params?: Record<string, string | number | boolean | undefined>
    /** Method */
    method?: RequestInit['method']
}): Promise<string> => {
    const url = new URL(config.url)
    Object.entries(config.params ?? {}).forEach(([key, value]) => {
        url.searchParams.append(key, value?.toString() ?? '')
    })
    const res = await fetch(url, config)
    return res.text()
}

/**
 * Get ics
 * @returns ics data
 */
export default async function getIcs({
    url,
    title,
}: {
    /** Url */
    url: string
    /** Title */
    title: string
}): Promise<string> {
    /** Equipe Id from URL */
    const equipeId = /\/equipe-([^)]+)\//.exec(url)?.[1] ?? ''

    /** Path to ICS file */
    const filePath = `${ICALS_FOLDER}/${equipeId}.ics`

    // Read from cache, if file was updated 1h ago max. That way, we can prevent spamming FFHB website
    if (existsSync(filePath) && Math.abs((await stat(filePath)).mtime.getTime() - Date.now()) / 36e5 < 1) {
        /** ICS file found */
        const ics = await readFile(filePath, 'utf-8')

        if (ics) {
            return ics
        }
    }

    /** Competition Id from URL */
    const competitionId = url.replace(/\/$/, '').split('/').at(-2) ?? ''

    /** Key used to to decipher */
    const cfkKey = await getCfkKey()

    /** Get rencontre list data */
    const rencontreList = decipher<FfhbApiCompetitionListResult>(
        await request({
            url: 'https://www.ffhandball.fr/wp-json/competitions/v1/computeBlockAttributes',
            method: 'GET',
            params: {
                block: 'competitions---rencontre-list',
                url_competition: competitionId,
                ext_equipe_id: equipeId,
            },
        }),
        cfkKey,
    )

    if (rencontreList.rencontres?.length === 0 || !rencontreList.poule) {
        throw new Error(`Aucune rencontres n'a été trouvé pour l'URL ${url} `)
    }

    /** Addresses (and more?) are scraped because they are not inside the API returns. And no others API seems to be available for these data */
    const details = await Promise.allSettled(
        rencontreList.rencontres?.map(async rencontre => {
            /** Base URL to be call */
            const baseUrl = url.replace(/\/$/, '').split('/').slice(0, -1).join('/')
            /** Poule ID */
            const pouleId = rencontre.extPouleId ?? rencontreList.poule?.ext_pouleId ?? ''
            /** Full rencontre URL */
            const rencontreUrl = `${baseUrl}/poule-${pouleId}/rencontre-${rencontre.ext_rencontreId ?? ''}`

            // Get raw HTML data from the page
            const addressData = await request({ url: rencontreUrl })
            // Convert HTML string to DOM
            const { document } = new JSDOM(addressData).window

            /** Address data found ont the page */
            // eslint-disable-next-line typescript/no-unsafe-type-assertion -- The page embeds the address as JSON in the attributes of its component
            const address = JSON.parse(
                document.querySelector('smartfire-component[name="competitions---rencontre-salle"]')?.getAttribute('attributes') ?? '{}',
            ) as FfhbApiAddressResult

            return { address }
        }) ?? [],
    )

    /** Main team name */
    const teamName = (() => {
        /** All Teams list from match */
        const teams =
            rencontreList.rencontres?.flatMap(rencontre => [rencontre.equipe1Libelle, rencontre.equipe2Libelle]).filter(x => !!x) ?? []

        // Sort teams by occurrence and return first one
        // This will be the team of the current championship
        return teams.toSorted((a, b) => teams.filter(team => team === a).length - teams.filter(team => team === b).length).pop()
    })()

    /**
     * Global informations about journees (date and numero).
     * Each journees is associated to a different pouleId (because some teams have multiple poules).
     */
    const journeesCache: Record<string, Array<FfhbApiJourneesResult>> = {
        // eslint-disable-next-line typescript/no-non-null-assertion, typescript/no-unsafe-type-assertion -- A poule of the API always has its id and journees, a JSON array
        [rencontreList.poule.ext_pouleId!]: JSON.parse(rencontreList.poule.journees!) as Array<FfhbApiJourneesResult>,
        // Check all rencontre to see if there is different poule(s)
        ...(
            await Promise.all(
                rencontreList.rencontres
                    ?.map(rencontre => rencontre.extPouleId)
                    // Filter to get only not default poule
                    .filter(
                        (extPouleId, index, array) =>
                            array.indexOf(extPouleId) === index && extPouleId !== rencontreList.poule?.ext_pouleId,
                    )
                    .map(async extPouleId => {
                        /** Get rencontre list data */
                        const newRencontreList = decipher<FfhbApiCompetitionListResult>(
                            await request({
                                url: 'https://www.ffhandball.fr/wp-json/competitions/v1/computeBlockAttributes',
                                method: 'GET',
                                params: {
                                    block: 'competitions---rencontre-list',
                                    url_competition: competitionId,
                                    ext_poule_id: extPouleId,
                                },
                            }),
                            cfkKey,
                        )

                        // eslint-disable-next-line typescript/no-unsafe-type-assertion -- The journees of a poule are a JSON array in the API
                        return { [extPouleId ?? '']: JSON.parse(newRencontreList.poule?.journees ?? '{}') as Array<FfhbApiJourneesResult> }
                    }) ?? [],
            )
        ).reduce((prev, curr) => ({ ...prev, ...curr }), {}),
    }

    /**
     * Events to be set in the calendar
     */
    const events: Array<ICalEventData> =
        rencontreList.rencontres
            ?.map((rencontre, i) => {
                /** Prefix for the summary event */
                const prefix =
                    (() => {
                        const lib = rencontre.phaseLibelle?.toLowerCase() ?? ''
                        // Ex: 'CDF XXX YYYY (1° TOUR)'
                        if (lib.includes('cdf ')) {
                            const phase = /\(([^)]+)\)/.exec(lib)?.[1]
                            // Ex: 'CDF XXX YYYY (1° TOUR)'
                            if (phase) {
                                return (
                                    {
                                        '1° tour': '1er tour',
                                        '2° tour': '2ème tour',
                                        '3° tour': '3ème tour',
                                        '1': '1er tour',
                                        '2': '2ème tour',
                                        '3': '3ème tour',
                                        '4': '4ème tour',
                                        '5': '5ème tour',
                                    }[phase] ?? phase.replace('°', '').replace('finales de secteurs ', '').replace('finales de zones ', '')
                                )
                            }
                            // Ex: 'FINALE CDF XXX YY'
                            return lib.split(' cdf ')[0] ?? rencontre.phaseLibelle
                        }
                        // Ex: '1ER TOUR DE COUPE UxxM'
                        if (lib.includes(' de coupe')) {
                            return lib.split(' de coupe')[0] ?? rencontre.phaseLibelle
                        }
                        // Ex : '1/4 DE FINALES COUPE UxxM'
                        if (lib.includes(' coupe ')) {
                            return lib.split(' coupe ')[0] ?? rencontre.phaseLibelle
                        }
                        // Ex : 'BARRAGES SENIORS 1DTM'
                        if (lib.includes('barrages ')) {
                            return 'Barrage'
                        }
                        return `J.${rencontre.journeeNumero ?? '?'}`
                    })() ?? ''

                /** Summary or title of the event */
                // eslint-disable-next-line typescript/prefer-nullish-coalescing -- An empty team name shows as ? too
                const summary = `${prefix.charAt(0).toUpperCase() + prefix.slice(1)} : ${rencontre.equipe1Libelle || '?'} vs ${rencontre.equipe2Libelle || '?'}`

                /** Journee url to be displayed in event content */
                const journeeUrl = rencontre.extPouleId
                    ? `${url.split('/').slice(0, -2).join('/')}/poule-${rencontre.extPouleId}/journee-${rencontre.journeeNumero ?? ''}/`.replace(
                          'https://www.',
                          '',
                      )
                    : null

                // If there's no date yet, we show a preview to the user that a match should occur this day
                if (!rencontre.date) {
                    /** Corresponding journee to the rencontre with no date */
                    const journee = journeesCache[rencontre.extPouleId ?? '']?.find(
                        jour => jour.journee_numero?.toString() === rencontre.journeeNumero,
                    )

                    if (!journee?.date_debut) {
                        return null
                    }

                    /** Arbitrary date set by the journee start and 8H00 */
                    const dt = new Date(journee.date_debut)
                    dt.setHours(8)

                    return {
                        description: ["⚠️ En attente d'une date précise pour la rencontre", journeeUrl ? `#️⃣ ${journeeUrl}` : null]
                            .filter(x => !!x)
                            .join('\n'),
                        start: dt,
                        end: dt,
                        timezone: 'Europe/Paris',
                        summary: `🔄️ ${summary}`,
                        url,
                    }
                }

                /** Start date of the rencontre */
                const dtStart = new Date(rencontre.date)
                /** End date of the rencontre (start + 1H30) */
                const dtEnd = new Date(dtStart.getTime() + 1.5 * 60 * 60 * 1000)

                /** Get status by the score */
                const status = (() => {
                    if (!rencontre.equipe1Score || !rencontre.equipe2Score) {
                        return ''
                    }
                    const isTeamOne = rencontre.equipe1Libelle?.toLowerCase().trim() === teamName?.toLowerCase().trim()
                    // eslint-disable-next-line unicorn/prefer-number-coercion -- Reads the leading integer of the score, 0 when there is none
                    const teamOneScore = parseInt(rencontre.equipe1Score, 10) || 0
                    // eslint-disable-next-line unicorn/prefer-number-coercion -- Reads the leading integer of the score, 0 when there is none
                    const teamTwoScore = parseInt(rencontre.equipe2Score, 10) || 0
                    if (isTeamOne ? teamOneScore > teamTwoScore : teamOneScore < teamTwoScore) {
                        return '✅'
                    }
                    if (isTeamOne ? teamOneScore < teamTwoScore : teamOneScore > teamTwoScore) {
                        return '❌'
                    }
                    return '🟠'
                })()

                /** Splitted file code to be generated FDM URL */
                const fileCode = rencontre.fdmCode?.split('') ?? []
                /** FDM URL */
                const fileUrl =
                    fileCode.length >= 4
                        ? `https://fdm.fdme.ffhandball.fr/${[fileCode[0], fileCode[1], fileCode[2], fileCode[3], rencontre.fdmCode].join(
                              '/',
                          )}.pdf`
                        : null

                /** The 0 or more arbitres of the journee */
                const referees = [rencontre.arbitre1, rencontre.arbitre2].filter((x): x is string => !!x)

                /** Location of the rencontre by the details results */
                const locations = (() => {
                    const address = details[i]
                    if (address?.status === 'fulfilled') {
                        return address.value.address
                    }
                    return {} as FfhbApiAddressResult
                })()

                return {
                    location: [
                        locations.equipement?.libelle,
                        locations.equipement?.rue,
                        locations.equipement?.codePostal,
                        locations.equipement?.ville,
                    ]
                        .map(x => x?.trim())
                        .filter(x => !!x)
                        .join(', ')
                        .toUpperCase(),
                    description: [
                        [
                            rencontre.equipe1Score && rencontre.equipe2Score
                                ? `${status} Score : ${rencontre.equipe1Score} - ${rencontre.equipe2Score}`
                                : '👉 À venir',
                            rencontre.equipe1ScoreMT && rencontre.equipe2ScoreMT
                                ? `(${rencontre.equipe1ScoreMT} - ${rencontre.equipe2ScoreMT})`
                                : '',
                        ]
                            .filter(x => !!x)
                            .join(' '),
                        fileUrl ? `🔗 ${fileUrl.replace('https://', '')}` : null,
                        referees.length > 0
                            ? `🧑‍⚖️ ${new Intl.ListFormat('fr-FR', { style: 'long', type: 'conjunction' }).format(referees)}`
                            : null,
                        journeeUrl ? `#️⃣ ${journeeUrl}` : null,
                    ]
                        .filter(x => !!x)
                        .join('\n'),
                    start: dtStart,
                    end: dtEnd,
                    timezone: 'Europe/Paris',
                    summary,
                    url,
                    attachments: fileUrl ? [fileUrl] : undefined,
                }
            })
            .filter(x => !!x) ?? []

    /**
     * Name of the calendar
     */
    const name: ICalCalendarData['name'] = (() => {
        const baseName = teamName ?? 'Équipe'

        /** First journee date debut cache */
        const firstDateDebut = journeesCache[Object.keys(journeesCache)[0] ?? '']?.[0]?.date_debut ?? ''
        /** Last journee date debut cache */
        const lastDateDebut = journeesCache[Object.keys(journeesCache).at(-1) ?? '']?.at(-1)?.date_debut ?? ''

        // Add years if possible to the calendar name
        if (firstDateDebut || lastDateDebut) {
            const years = [new Date(firstDateDebut).getFullYear(), new Date(lastDateDebut).getFullYear()]
                .filter((value, index, self) => value && self.indexOf(value) === index)
                .join(' - ')
            return `${baseName} (${years})`
        }

        return baseName
    })()

    /** Calendar object */
    const cal = ical({
        name: title || name,
        events,
    })

    // Create cache folder if does not exists yet
    if (!existsSync(ICALS_FOLDER)) {
        await mkdir(ICALS_FOLDER)
    }

    // Save to cache
    await writeFile(filePath, ical({ name, events }).toString())

    return cal.toString()
}
