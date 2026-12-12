import FlaskConical from 'lucide-react/icons/flask-conical'

const SETUP = `${import.meta.env.SETUP_URL}/`

export function DemoBanner() {
    return (
        <div className="flex shrink-0 items-center gap-3 border-line border-b bg-primary-soft px-4 py-2.5 text-sm">
            <FlaskConical size={16} className="shrink-0 text-accent" />
            <p className="min-w-0 flex-1">
                <span className="font-semibold">A demo with made-up mail.</span> Nothing you do
                leaves this tab.
            </p>
            <a href={SETUP} className="shrink-0 font-semibold text-accent hover:underline">
                Set up yours
            </a>
        </div>
    )
}
