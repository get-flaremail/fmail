import type { LabelColor } from '@flaremail/worker/contract'

interface LabelStyle {
    name: string
    tag: string
    icon: string
    swatch: string
}

// Each class is written out whole, so that Tailwind finds it
export const LABEL_STYLES: Record<LabelColor, LabelStyle> = {
    gray: {
        name: 'Gray',
        tag: 'bg-label-gray/15 text-label-gray',
        icon: 'fill-label-gray text-label-gray',
        swatch: 'bg-label-gray',
    },
    red: {
        name: 'Red',
        tag: 'bg-label-red/15 text-label-red',
        icon: 'fill-label-red text-label-red',
        swatch: 'bg-label-red',
    },
    orange: {
        name: 'Orange',
        tag: 'bg-label-orange/15 text-label-orange',
        icon: 'fill-label-orange text-label-orange',
        swatch: 'bg-label-orange',
    },
    yellow: {
        name: 'Yellow',
        tag: 'bg-label-yellow/15 text-label-yellow',
        icon: 'fill-label-yellow text-label-yellow',
        swatch: 'bg-label-yellow',
    },
    green: {
        name: 'Green',
        tag: 'bg-label-green/15 text-label-green',
        icon: 'fill-label-green text-label-green',
        swatch: 'bg-label-green',
    },
    teal: {
        name: 'Teal',
        tag: 'bg-label-teal/15 text-label-teal',
        icon: 'fill-label-teal text-label-teal',
        swatch: 'bg-label-teal',
    },
    blue: {
        name: 'Blue',
        tag: 'bg-label-blue/15 text-label-blue',
        icon: 'fill-label-blue text-label-blue',
        swatch: 'bg-label-blue',
    },
    purple: {
        name: 'Purple',
        tag: 'bg-label-purple/15 text-label-purple',
        icon: 'fill-label-purple text-label-purple',
        swatch: 'bg-label-purple',
    },
}
