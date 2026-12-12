import type { Device, Me, User } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import Monitor from 'lucide-react/icons/monitor'
import Smartphone from 'lucide-react/icons/smartphone'
import { useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { showToast } from '#ui/toast.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { listDate } from '@/lib/format.ts'
import { mailKeys, queryClient, useDevices, usePeople } from '@/lib/queries.ts'
import { ApproveDevice } from '@/people/approve.tsx'
import { signOut } from '@/people/session.ts'
import { SettingsPart } from '@/settings/parts.tsx'

const PLATFORMS: Readonly<Record<string, string>> = {
    web: 'Browser',
    ios: 'iPhone or iPad',
    android: 'Android',
}

function DeviceRow({ device, owner }: { device: Device; owner: string | null }) {
    const [asking, setAsking] = useState(false)
    const remove = useMutation({
        mutationFn: () => (device.current ? signOut() : mailbox.removeDevice(device.id)),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: mailKeys.devices })
            queryClient.invalidateQueries({ queryKey: mailKeys.people })
            if (!device.current) showToast(`${device.name} is signed out.`)
        },
        onError: (error) => showToast(problemOf(error)),
    })
    const Icon = device.platform === 'web' ? Monitor : Smartphone
    return (
        <li className="flex items-center gap-4 py-3">
            <Icon size={20} className="shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
                <p className="truncate">
                    {device.name}
                    {device.current ? (
                        <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-accent text-xs">
                            This browser
                        </span>
                    ) : null}
                </p>
                <p className="truncate text-muted text-xs">
                    {[
                        owner,
                        PLATFORMS[device.platform] ?? device.platform,
                        `active ${listDate(device.lastSeenAt)}`,
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </p>
            </div>
            <QuietButton disabled={remove.isPending} onClick={() => setAsking(true)}>
                {device.current ? 'Sign out' : 'Remove'}
            </QuietButton>
            <ConfirmDialog
                opening={{ open: asking, onOpenChange: setAsking }}
                title={device.current ? 'Sign out of this browser?' : `Remove ${device.name}?`}
                text={
                    device.current
                        ? 'To use the mailbox here again, sign in again.'
                        : 'It is signed out at once. To use it again, sign it in again.'
                }
                confirm={device.current ? 'Sign out' : 'Remove'}
                onConfirm={() => remove.mutate()}
            />
        </li>
    )
}

function ownerOf(device: Device, people: readonly User[] | undefined) {
    const person = people?.find((each) => each.id === device.userId)
    return person ? person.name || (person.role === 'owner' ? 'Owner' : 'Member') : null
}

function PeopleDevices({ devices }: { devices: readonly Device[] }) {
    const people = usePeople()
    return (
        <ul aria-label="Devices" className="divide-y divide-line">
            {devices.map((device) => (
                <DeviceRow key={device.id} device={device} owner={ownerOf(device, people.data)} />
            ))}
        </ul>
    )
}

function DeviceList({ me }: { me: Me }) {
    const devices = useDevices()
    if (devices.isPending) return <div role="status" aria-label="Loading" className="h-24" />
    if (devices.isError) {
        return (
            <div className="flex flex-col items-start gap-2">
                <p role="alert" className="text-danger">
                    {problemOf(devices.error)}
                </p>
                <PrimaryButton onClick={() => devices.refetch()}>Try again</PrimaryButton>
            </div>
        )
    }
    if (me.role === 'owner') return <PeopleDevices devices={devices.data} />
    return (
        <ul aria-label="Devices" className="divide-y divide-line">
            {devices.data.map((device) => (
                <DeviceRow key={device.id} device={device} owner={null} />
            ))}
        </ul>
    )
}

export function DeviceSettings({ me }: { me: Me }) {
    return (
        <>
            <SettingsPart
                title="Sign in another device"
                about="Open the mailbox on the new device. A code appears there: scan it with the FlareMail phone app, or type it here."
            >
                <ApproveDevice initialCode="" />
            </SettingsPart>
            <SettingsPart
                title="Signed-in devices"
                about={
                    me.role === 'owner'
                        ? "Everyone's devices. Removing one signs it out at once."
                        : 'Removing one signs it out at once.'
                }
            >
                <DeviceList me={me} />
            </SettingsPart>
        </>
    )
}
