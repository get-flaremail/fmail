import { encode } from 'uqr'

// Black on white in both themes, which every scanner reads
export function QrCode({ text, label }: { text: string; label: string }) {
    const { data, size } = encode(text, { ecc: 'M', border: 2 })
    const modules = data.flatMap((row, y) =>
        row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))
    )
    return (
        <svg
            role="img"
            aria-label={label}
            viewBox={`0 0 ${size} ${size}`}
            shapeRendering="crispEdges"
            className="size-44 rounded-lg bg-white"
        >
            <path d={modules.join('')} fill="#000" />
        </svg>
    )
}
