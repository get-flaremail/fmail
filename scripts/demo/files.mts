import type { Browser } from 'playwright-core'
import type { FileName } from './mail.mts'

export interface DemoFile {
    type: string
    bytes: Buffer
}

const WIDTH = 1200
const HEIGHT = 900

const SUNSET = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b3d8a"/><stop offset="0.45" stop-color="#e8705a"/><stop offset="0.7" stop-color="#ffb46b"/></linearGradient>
<linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e98a62"/><stop offset="0.25" stop-color="#3d5a8a"/><stop offset="1" stop-color="#1d2b4a"/></linearGradient>
</defs>
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#sky)"/>
<circle cx="760" cy="560" r="90" fill="#ffd98a"/>
<rect y="600" width="${WIDTH}" height="300" fill="url(#sea)"/>
<g fill="#ffe2a8" opacity="0.7"><rect x="700" y="625" width="120" height="5" rx="2"/><rect x="720" y="655" width="80" height="4" rx="2"/><rect x="735" y="685" width="50" height="4" rx="2"/></g>
<path d="M0 520 L80 470 L170 500 L260 440 L360 490 L420 470 L460 600 L0 600 Z" fill="#3a2747"/>
<g fill="#4b3358"><rect x="30" y="500" width="60" height="100"/><rect x="100" y="470" width="50" height="130"/><rect x="160" y="510" width="70" height="90"/><rect x="240" y="455" width="45" height="145"/><rect x="295" y="495" width="75" height="105"/><rect x="380" y="520" width="50" height="80"/></g>
<g fill="#ffcf7a"><rect x="45" y="520" width="10" height="14"/><rect x="115" y="490" width="10" height="14"/><rect x="180" y="530" width="10" height="14"/><rect x="255" y="480" width="10" height="14"/><rect x="315" y="515" width="10" height="14"/><rect x="335" y="545" width="10" height="14"/></g>
<path d="M520 600 L520 470 M1100 600 L1100 470" stroke="#2c1f38" stroke-width="12"/>
<path d="M440 600 Q810 470 1200 600" fill="none" stroke="#2c1f38" stroke-width="8"/>
<path d="M440 520 L1200 520" stroke="#2c1f38" stroke-width="10"/>
</svg>`

const TRAM = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb8e8"/><stop offset="1" stop-color="#cfe6f5"/></linearGradient></defs>
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#sky)"/>
<g><rect x="0" y="150" width="260" height="600" fill="#f2c94c"/><rect x="260" y="230" width="230" height="520" fill="#e8a0a8"/><rect x="490" y="300" width="250" height="450" fill="#7aa6c9"/><rect x="740" y="370" width="230" height="380" fill="#f4efe6"/><rect x="970" y="430" width="230" height="320" fill="#e9b36b"/></g>
<g fill="#ffffff" opacity="0.85"><rect x="40" y="210" width="50" height="70" rx="6"/><rect x="150" y="210" width="50" height="70" rx="6"/><rect x="40" y="330" width="50" height="70" rx="6"/><rect x="150" y="330" width="50" height="70" rx="6"/><rect x="300" y="290" width="50" height="70" rx="6"/><rect x="400" y="290" width="50" height="70" rx="6"/><rect x="530" y="360" width="50" height="70" rx="6"/><rect x="640" y="360" width="50" height="70" rx="6"/><rect x="780" y="430" width="50" height="70" rx="6"/><rect x="880" y="430" width="50" height="70" rx="6"/><rect x="1010" y="490" width="50" height="70" rx="6"/><rect x="1110" y="490" width="50" height="70" rx="6"/></g>
<path d="M0 760 L1200 640 L1200 ${HEIGHT} L0 ${HEIGHT} Z" fill="#8c8c8c"/>
<path d="M0 820 L1200 700" stroke="#5d5d5d" stroke-width="6"/><path d="M0 860 L1200 740" stroke="#5d5d5d" stroke-width="6"/>
<g transform="translate(330 470) rotate(-5.7)">
<rect x="0" y="0" width="470" height="250" rx="34" fill="#f5c518"/>
<rect x="0" y="170" width="470" height="26" fill="#c8372d"/>
<g fill="#cfe3f2"><rect x="30" y="40" width="80" height="100" rx="12"/><rect x="130" y="40" width="80" height="100" rx="12"/><rect x="230" y="40" width="80" height="100" rx="12"/><rect x="330" y="40" width="110" height="100" rx="12"/></g>
<rect x="160" y="-40" width="150" height="40" rx="8" fill="#3a3a3a"/>
<path d="M235 -40 L235 -120" stroke="#3a3a3a" stroke-width="6"/>
<circle cx="90" cy="265" r="30" fill="#3a3a3a"/><circle cx="380" cy="265" r="30" fill="#3a3a3a"/>
<text x="395" y="30" font-family="Helvetica" font-size="26" font-weight="700" fill="#3a3a3a">28</text>
</g>
<path d="M0 118 C300 100 700 140 1200 96" stroke="#3a3a3a" stroke-width="3" fill="none"/>
</svg>`

const INVOICE = `<!doctype html><html><head><meta charset="utf-8"><style>
body { font: 14px/1.5 Helvetica, Arial, sans-serif; color: #222; margin: 56px; }
h1 { font-size: 28px; margin: 0 0 4px; } .muted { color: #777; }
table { width: 100%; border-collapse: collapse; margin-top: 32px; }
th, td { text-align: left; padding: 10px 0; border-bottom: 1px solid #ddd; } td.amount, th.amount { text-align: right; }
.total td { font-weight: 700; border-bottom: none; }
</style></head><body>
<h1>Invoice INV-2041</h1>
<div class="muted">Lena Ortiz Illustration · lena@ortizillustration.example</div>
<p style="margin-top:32px">Bill to:<br>Rivera Studio<br>hello@rivera.example</p>
<table>
<tr><th>Item</th><th class="amount">Amount</th></tr>
<tr><td>Spot illustrations for the website (6)</td><td class="amount">€1,080.00</td></tr>
<tr><td>Two rounds of changes</td><td class="amount">€120.00</td></tr>
<tr class="total"><td>Total</td><td class="amount">€1,200.00</td></tr>
</table>
<p class="muted" style="margin-top:32px">Payment is due within 30 days. Thank you!</p>
</body></html>`

function stamp(date: Date) {
    return date.toISOString().replaceAll('-', '').replaceAll(':', '').replace('.000', '')
}

function invite(now: Date) {
    const start = new Date(now)
    start.setUTCDate(start.getUTCDate() + ((4 - start.getUTCDay() + 7) % 7 || 7))
    start.setUTCHours(10, 0, 0, 0)
    const end = new Date(start.getTime() + 60 * 60 * 1000)
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Northwind//Calendar//EN',
        'METHOD:REQUEST',
        'BEGIN:VEVENT',
        'UID:design-review@northwind.example',
        `DTSTAMP:${stamp(now)}`,
        `DTSTART:${stamp(start)}`,
        `DTEND:${stamp(end)}`,
        'SUMMARY:Design review',
        'LOCATION:Room 3',
        'ORGANIZER;CN=Priya Shah:mailto:priya@northwind.example',
        'ATTENDEE;CN=Alex Rivera:mailto:alex@rivera.example',
        'ATTENDEE;CN=Tom Becker:mailto:tom@northwind.example',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
    ].join('\r\n')
}

export async function drawFiles(browser: Browser): Promise<Map<FileName, DemoFile>> {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
    const photo = async (svg: string) => {
        await page.setContent(
            `<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`
        )
        return page.screenshot({ type: 'jpeg', quality: 82 })
    }
    const sunset = await photo(SUNSET)
    const tram = await photo(TRAM)
    await page.setContent(INVOICE)
    const invoice = await page.pdf({ format: 'A4' })
    await page.close()
    return new Map<FileName, DemoFile>([
        ['lisbon-sunset.jpg', { type: 'image/jpeg', bytes: sunset }],
        ['tram-28.jpg', { type: 'image/jpeg', bytes: tram }],
        ['invoice-2041.pdf', { type: 'application/pdf', bytes: invoice }],
        ['invite.ics', { type: 'text/calendar', bytes: Buffer.from(invite(new Date())) }],
    ])
}
