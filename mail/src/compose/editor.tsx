import type { DraftId } from '@flaremail/worker/contract'
import Image from '@tiptap/extension-image'
import TextAlign from '@tiptap/extension-text-align'
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style'
import type { EditorView } from '@tiptap/pm/view'
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import AlignCenter from 'lucide-react/icons/align-center'
import AlignLeft from 'lucide-react/icons/align-left'
import AlignRight from 'lucide-react/icons/align-right'
import Bold from 'lucide-react/icons/bold'
import Italic from 'lucide-react/icons/italic'
import Link from 'lucide-react/icons/link'
import List from 'lucide-react/icons/list'
import ListOrdered from 'lucide-react/icons/list-ordered'
import Palette from 'lucide-react/icons/palette'
import Quote from 'lucide-react/icons/quote'
import RemoveFormatting from 'lucide-react/icons/remove-formatting'
import Strikethrough from 'lucide-react/icons/strikethrough'
import Type from 'lucide-react/icons/type'
import Underline from 'lucide-react/icons/underline'
import * as Popover from 'radix-ui/popover'
import { type ReactNode, use, useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { Menu } from '#ui/menu.tsx'
import { showToast } from '#ui/toast.ts'
import {
    draftImages,
    mailText,
    rememberPreview,
    toEditorHtml,
    toMailHtml,
} from '@/compose/mail-html.ts'
import { attach, changeContent, composerOf } from '@/compose/store.ts'
import { imagesNeedToken } from '@/lib/connection.ts'

const MailImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            upload: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-upload'),
                renderHTML: (attributes: Record<string, unknown>) =>
                    typeof attributes.upload === 'string'
                        ? { 'data-upload': attributes.upload }
                        : {},
            },
        }
    },
})

const EXTENSIONS = [
    StarterKit.configure({
        heading: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    }),
    TextStyle,
    Color,
    FontSize,
    TextAlign.configure({ types: ['paragraph'] }),
    MailImage,
]

const SIZES = [
    { label: 'Small', value: '12px' },
    { label: 'Normal', value: null },
    { label: 'Large', value: '18px' },
    { label: 'Huge', value: '28px' },
]

const COLORS = [
    { label: 'Black', value: null },
    { label: 'Gray', value: '#5f6368' },
    { label: 'Red', value: '#c5221f' },
    { label: 'Orange', value: '#b3530b' },
    { label: 'Green', value: '#18753a' },
    { label: 'Blue', value: '#1a62c9' },
    { label: 'Purple', value: '#8430ce' },
]

function insertImages(input: {
    composer: DraftId
    view: EditorView
    files: FileList | undefined
    at: number | null
}) {
    const images = [...(input.files ?? [])].filter((file) => file.type.startsWith('image/'))
    const type = input.view.state.schema.nodes.image
    if (images.length === 0 || !type) return false
    for (const file of images) {
        const started = attach({ composer: input.composer, file, inline: true })
        if (started.kind === 'refused') {
            showToast(started.problem)
            continue
        }
        const preview = URL.createObjectURL(file)
        rememberPreview(started.id, preview)
        const node = type.create({ src: preview, alt: file.name, upload: started.id })
        const { tr } = input.view.state
        input.view.dispatch(
            input.at === null ? tr.replaceSelectionWith(node) : tr.insert(input.at, node)
        )
    }
    return true
}

function ToolButton({
    label,
    pressed,
    onClick,
    children,
}: {
    label: string
    pressed?: boolean
    onClick: () => void
    children: ReactNode
}) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={pressed}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onClick}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover aria-pressed:bg-active aria-pressed:text-fg"
        >
            {children}
        </button>
    )
}

const backToText = (editor: Editor) => (event: Event) => {
    event.preventDefault()
    editor.view.focus()
}

function LinkButton({ editor, active }: { editor: Editor; active: boolean }) {
    const [open, setOpen] = useState(false)
    const [address, setAddress] = useState('')
    const inputId = useId()
    return (
        <Popover.Root
            open={open}
            onOpenChange={(next) => {
                setOpen(next)
                if (next) setAddress(String(editor.getAttributes('link').href ?? ''))
            }}
        >
            <Popover.Trigger asChild={true}>
                <button
                    type="button"
                    aria-label="Link"
                    title="Link"
                    aria-pressed={active}
                    className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover aria-pressed:bg-active aria-pressed:text-fg"
                >
                    <Link size={16} />
                </button>
            </Popover.Trigger>
            <Popover.Portal>
                <Popover.Content
                    side="top"
                    sideOffset={6}
                    onCloseAutoFocus={backToText(editor)}
                    className="z-50 flex w-80 flex-col gap-2 rounded-xl bg-raised p-3 text-fg shadow-float"
                >
                    <form
                        className="flex flex-col gap-2"
                        onSubmit={(event) => {
                            event.preventDefault()
                            const href = address.trim()
                            const chain = editor.chain().focus().extendMarkRange('link')
                            if (href) chain.setLink({ href }).run()
                            else chain.unsetLink().run()
                            setOpen(false)
                        }}
                    >
                        <label htmlFor={inputId} className="text-muted text-xs">
                            Web address
                        </label>
                        <input
                            id={inputId}
                            value={address}
                            onChange={(event) => setAddress(event.target.value)}
                            placeholder="https://"
                            className="h-9 rounded-lg border border-line-strong bg-transparent px-2 outline-none focus:border-primary"
                        />
                        <div className="flex justify-end gap-2">
                            {active ? (
                                <QuietButton
                                    onClick={() => {
                                        editor
                                            .chain()
                                            .focus()
                                            .extendMarkRange('link')
                                            .unsetLink()
                                            .run()
                                        setOpen(false)
                                    }}
                                >
                                    Remove
                                </QuietButton>
                            ) : null}
                            <PrimaryButton type="submit">Apply</PrimaryButton>
                        </div>
                    </form>
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    )
}

function Toolbar({ editor }: { editor: Editor }) {
    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
            underline: current.isActive('underline'),
            strike: current.isActive('strike'),
            link: current.isActive('link'),
            bullets: current.isActive('bulletList'),
            numbers: current.isActive('orderedList'),
            quote: current.isActive('blockquote'),
        }),
    })
    const chain = () => editor.chain().focus()
    return (
        <div
            role="toolbar"
            aria-label="Formatting"
            className="flex flex-wrap items-center gap-0.5 px-2 py-1"
        >
            <Menu.Root>
                <Menu.Trigger asChild={true}>
                    <button
                        type="button"
                        aria-label="Text size"
                        title="Text size"
                        className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover"
                    >
                        <Type size={16} />
                    </button>
                </Menu.Trigger>
                <Menu.Content
                    side="top"
                    align="start"
                    className="min-w-36"
                    onCloseAutoFocus={backToText(editor)}
                >
                    {SIZES.map((size) => (
                        <Menu.Item
                            key={size.label}
                            onSelect={() =>
                                size.value
                                    ? chain().setFontSize(size.value).run()
                                    : chain().unsetFontSize().run()
                            }
                        >
                            {size.label}
                        </Menu.Item>
                    ))}
                </Menu.Content>
            </Menu.Root>
            <ToolButton
                label="Bold"
                pressed={state.bold}
                onClick={() => chain().toggleBold().run()}
            >
                <Bold size={16} />
            </ToolButton>
            <ToolButton
                label="Italic"
                pressed={state.italic}
                onClick={() => chain().toggleItalic().run()}
            >
                <Italic size={16} />
            </ToolButton>
            <ToolButton
                label="Underline"
                pressed={state.underline}
                onClick={() => chain().toggleUnderline().run()}
            >
                <Underline size={16} />
            </ToolButton>
            <ToolButton
                label="Strikethrough"
                pressed={state.strike}
                onClick={() => chain().toggleStrike().run()}
            >
                <Strikethrough size={16} />
            </ToolButton>
            <Menu.Root>
                <Menu.Trigger asChild={true}>
                    <button
                        type="button"
                        aria-label="Text color"
                        title="Text color"
                        className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover"
                    >
                        <Palette size={16} />
                    </button>
                </Menu.Trigger>
                <Menu.Content
                    side="top"
                    align="start"
                    className="min-w-36"
                    onCloseAutoFocus={backToText(editor)}
                >
                    {COLORS.map((color) => (
                        <Menu.Item
                            key={color.label}
                            onSelect={() =>
                                color.value
                                    ? chain().setColor(color.value).run()
                                    : chain().unsetColor().run()
                            }
                        >
                            <span
                                className="size-3 rounded-full border border-line-strong"
                                style={{ background: color.value ?? 'var(--fg)' }}
                            />
                            {color.label}
                        </Menu.Item>
                    ))}
                </Menu.Content>
            </Menu.Root>
            <LinkButton editor={editor} active={state.link} />
            <ToolButton
                label="Bulleted list"
                pressed={state.bullets}
                onClick={() => chain().toggleBulletList().run()}
            >
                <List size={16} />
            </ToolButton>
            <ToolButton
                label="Numbered list"
                pressed={state.numbers}
                onClick={() => chain().toggleOrderedList().run()}
            >
                <ListOrdered size={16} />
            </ToolButton>
            <ToolButton
                label="Quote"
                pressed={state.quote}
                onClick={() => chain().toggleBlockquote().run()}
            >
                <Quote size={16} />
            </ToolButton>
            <ToolButton label="Align left" onClick={() => chain().setTextAlign('left').run()}>
                <AlignLeft size={16} />
            </ToolButton>
            <ToolButton label="Align center" onClick={() => chain().setTextAlign('center').run()}>
                <AlignCenter size={16} />
            </ToolButton>
            <ToolButton label="Align right" onClick={() => chain().setTextAlign('right').run()}>
                <AlignRight size={16} />
            </ToolButton>
            <ToolButton
                label="Remove formatting"
                onClick={() => chain().unsetAllMarks().clearNodes().unsetTextAlign().run()}
            >
                <RemoveFormatting size={16} />
            </ToolButton>
        </div>
    )
}

export default function MailEditor({
    composer,
    html,
    focus,
}: {
    composer: DraftId
    html: string
    focus: 'start' | 'none'
}) {
    const [opened] = useState(html)
    if (imagesNeedToken) use(draftImages(opened))
    const editor = useEditor({
        extensions: EXTENSIONS,
        content: toEditorHtml(html),
        autofocus: focus === 'start' ? 'start' : false,
        shouldRerenderOnTransaction: false,
        editorProps: {
            attributes: {
                role: 'textbox',
                'aria-multiline': 'true',
                'aria-label': 'Message',
                class: 'fmail-editor min-h-40 px-4 py-3 outline-none',
            },
            handlePaste: (view, event) =>
                insertImages({ composer, view, files: event.clipboardData?.files, at: null }),
            handleDrop: (view, event) =>
                insertImages({
                    composer,
                    view,
                    files: event.dataTransfer?.files,
                    at: view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null,
                }),
        },
        onUpdate: ({ editor: current }) => {
            const html = toMailHtml(current.getHTML())
            if (html === composerOf(composer)?.content.html) return
            changeContent(composer, { html, text: mailText(html) })
        },
    })
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <EditorContent editor={editor} className="min-h-0 flex-1 overflow-y-auto" />
            <Toolbar editor={editor} />
        </div>
    )
}
