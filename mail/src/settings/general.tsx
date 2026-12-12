import type { Me } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import Share2 from 'lucide-react/icons/share-2'
import { useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { showToast } from '#ui/toast.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'
import { GetThePhoneApp } from '@/people/sign-in.tsx'
import { Choices, SettingsPart } from '@/settings/parts.tsx'
import { FIELD, FIELD_LABEL } from '@/settings/styles.ts'
import { IMAGE_CHOICES, THEMES, useSettings } from '@/store/settings.ts'

const SITE = 'https://flaremail.app/'

function YourName({ me }: { me: Me }) {
    const [name, setName] = useState(me.name)
    const inputId = useId()
    const rename = useMutation({
        mutationFn: () => mailbox.rename(name.trim()),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: mailKeys.me })
            showToast('Your name is saved.')
        },
    })
    return (
        <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
                event.preventDefault()
                rename.mutate()
            }}
        >
            <div className="flex flex-col gap-1.5">
                <label htmlFor={inputId} className={FIELD_LABEL}>
                    Name
                </label>
                <input
                    id={inputId}
                    value={name}
                    maxLength={100}
                    onChange={(event) => setName(event.target.value)}
                    className={`${FIELD} w-72`}
                />
            </div>
            <PrimaryButton type="submit" disabled={rename.isPending || name.trim() === me.name}>
                Save
            </PrimaryButton>
            {rename.error ? (
                <p role="alert" className="w-full text-danger text-sm">
                    {problemOf(rename.error)}
                </p>
            ) : null}
        </form>
    )
}

async function tellAFriend() {
    const shared = {
        title: 'FlareMail',
        text: 'Your own mail, on your own Cloudflare account.',
        url: SITE,
    }
    if (navigator.share) {
        await navigator.share(shared).catch(() => undefined)
        return
    }
    await navigator.clipboard.writeText(SITE)
    showToast('The link to FlareMail is copied.')
}

export function GeneralSettings({ me }: { me: Me }) {
    const theme = useSettings((settings) => settings.theme)
    const setTheme = useSettings((settings) => settings.setTheme)
    const images = useSettings((settings) => settings.images)
    const setImages = useSettings((settings) => settings.setImages)
    return (
        <>
            <SettingsPart
                title="Your name"
                about="Devices and People show it. Mail that you send shows it too, unless the address has a name of its own in Addresses."
            >
                <YourName me={me} />
            </SettingsPart>
            <SettingsPart title="Theme" about="For this browser.">
                <Choices
                    name="Theme"
                    choices={THEMES.map((choice) => ({ value: choice.theme, label: choice.label }))}
                    value={theme}
                    onChange={setTheme}
                />
            </SettingsPart>
            <SettingsPart
                title="Images in mail"
                about="Images from the web come through the mailbox, which hides your address from the sender. Asking first also hides when you open the mail. For this browser."
            >
                <Choices
                    name="Images in mail"
                    choices={IMAGE_CHOICES.map((choice) => ({
                        value: choice.images,
                        label: choice.label,
                    }))}
                    value={images}
                    onChange={setImages}
                />
            </SettingsPart>
            <SettingsPart
                title="Your phone"
                about="Read and send this mail on your phone, with notifications."
            >
                <GetThePhoneApp />
            </SettingsPart>
            <SettingsPart
                title="Tell a friend"
                about="FlareMail is free, and sets up mail on a person's own Cloudflare account in a few minutes."
            >
                <QuietButton onClick={() => tellAFriend()}>
                    <Share2 size={16} />
                    Share FlareMail
                </QuietButton>
            </SettingsPart>
        </>
    )
}
