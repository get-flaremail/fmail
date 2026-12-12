import type { Me } from '@flaremail/worker/contract'
import { Link, useParams } from '@tanstack/react-router'
import { type ReactNode, useEffect } from 'react'
import * as z from 'zod/mini'
import { useMe } from '@/lib/queries.ts'
import { NotFound } from '@/mail/shell.tsx'
import { AddressSettings } from '@/settings/addresses.tsx'
import { DeviceSettings } from '@/settings/devices.tsx'
import { GeneralSettings } from '@/settings/general.tsx'
import { PasswordSettings } from '@/settings/password.tsx'
import { PeopleSettings } from '@/settings/people.tsx'
import { WebhookSettings } from '@/settings/webhooks.tsx'

const sectionSchema = z.enum(['general', 'addresses', 'password', 'devices', 'people', 'webhooks'])
type Section = z.infer<typeof sectionSchema>

const everyone = () => true
const owners = (me: Me) => me.role === 'owner'
const workerHasPasswords = (me: Me) => me.hasPassword !== undefined

const SECTIONS: readonly { section: Section; label: string; shows: (me: Me) => boolean }[] = [
    { section: 'general', label: 'General', shows: everyone },
    { section: 'addresses', label: 'Addresses', shows: everyone },
    { section: 'password', label: 'Password', shows: workerHasPasswords },
    { section: 'devices', label: 'Devices', shows: everyone },
    { section: 'people', label: 'People', shows: owners },
    { section: 'webhooks', label: 'Webhooks', shows: owners },
]

function sectionContent(section: Section, me: Me): ReactNode {
    switch (section) {
        case 'general':
            return <GeneralSettings me={me} />
        case 'addresses':
            return <AddressSettings me={me} />
        case 'password':
            return workerHasPasswords(me) ? <PasswordSettings me={me} /> : null
        case 'devices':
            return <DeviceSettings me={me} />
        case 'people':
            return owners(me) ? <PeopleSettings me={me} /> : null
        case 'webhooks':
            return owners(me) ? <WebhookSettings me={me} /> : null
        default: {
            const exhaustive: never = section
            return exhaustive
        }
    }
}

export function SettingsScreen() {
    const param = useParams({ from: '/mail/settings/$section', select: (params) => params.section })
    const me = useMe().data
    const parsed = sectionSchema.safeParse(param)
    const sections = me ? SECTIONS.filter((each) => each.shows(me)) : []
    const current = sections.find((each) => parsed.success && each.section === parsed.data)
    useEffect(() => {
        document.title = current ? `${current.label} - Settings - FMail` : 'Settings - FMail'
    }, [current])
    if (!me) return null
    if (!current) return <NotFound />
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 border-line border-b px-6 pt-4">
                <h1 className="text-xl">Settings</h1>
                <nav aria-label="Settings" className="mt-2 flex gap-1">
                    {sections.map((each) => (
                        <Link
                            key={each.section}
                            to="/settings/$section"
                            params={{ section: each.section }}
                            aria-current={each.section === current.section ? 'page' : undefined}
                            className="border-transparent border-b-2 px-3 py-2 text-muted text-sm hover:text-fg aria-[current=page]:border-primary aria-[current=page]:font-medium aria-[current=page]:text-fg"
                        >
                            {each.label}
                        </Link>
                    ))}
                </nav>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6">
                {sectionContent(current.section, me)}
            </div>
        </div>
    )
}
