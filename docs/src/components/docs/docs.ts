import { type CollectionEntry, getCollection } from 'astro:content'
import type { ImageMetadata } from 'astro'

export type DocsPage = CollectionEntry<'docs'>

export const docsPages = async () =>
    (await getCollection('docs')).sort((a, b) => a.data.order - b.data.order)

export const pathOf = (page: DocsPage) => (page.id === 'index' ? '/docs/' : `/docs/${page.id}/`)

const SHOTS = import.meta.glob<{ default: ImageMetadata }>('../../assets/docs/*.webp', {
    eager: true,
})

export const SHOT_PIXEL_RATIO = 2

export function shotOf(name: string) {
    const image = SHOTS[`../../assets/docs/${name}`]?.default
    if (!image) throw new Error(`src/assets/docs has no picture called ${name}`)
    return image
}
