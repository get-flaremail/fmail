export interface Person {
    name: string
    address: string
}

export const ALEX: Person = { name: 'Alex Rivera', address: 'alex@rivera.example' }
export const STUDIO: Person = { name: 'Rivera Studio', address: 'hello@rivera.example' }

const PRIYA: Person = { name: 'Priya Shah', address: 'priya@northwind.example' }
const TOM: Person = { name: 'Tom Becker', address: 'tom@northwind.example' }
const MAYA: Person = { name: 'Maya Rivera', address: 'maya@riverafamily.example' }
const JONAS: Person = { name: 'Jonas Weber', address: 'jonas@weber.example' }
const DANIEL: Person = { name: 'Daniel Costa', address: 'daniel@costahomes.example' }
const LENA: Person = { name: 'Lena Ortiz', address: 'lena@ortizillustration.example' }
const KENJI: Person = { name: 'Kenji Mori', address: 'kenji@moripottery.example' }
const GRACE: Person = { name: 'Grace Kim', address: 'grace@kimstudio.example' }

const SETUP_URL = `https://${process.env.FMAIL_DOMAIN || 'setup.flaremail.app'}`

export type FileName = 'lisbon-sunset.jpg' | 'tram-28.jpg' | 'invoice-2041.pdf' | 'invite.ics'

export interface Message {
    from: Person
    to: Person[]
    cc?: Person[]
    hoursAgo: number
    text: string
    html?: string
    files?: FileName[]
}

export interface Conversation {
    subject: string
    messages: Message[]
    unread?: true
    starred?: true
    place?: 'archive' | 'trash'
    labels?: LabelName[]
    unsubscribe?: string
    demoOnly?: true
}

export type LabelName = 'Work' | 'Family' | 'Receipts' | 'Travel'

export const LABELS: { name: LabelName; color: 'blue' | 'green' | 'yellow' | 'purple' }[] = [
    { name: 'Work', color: 'blue' },
    { name: 'Family', color: 'green' },
    { name: 'Receipts', color: 'yellow' },
    { name: 'Travel', color: 'purple' },
]

export const isAlex = (person: Person) =>
    person.address === ALEX.address || person.address === STUDIO.address

function card(input: { title: string; lines: string[]; footer: string; accent: string }) {
    const rows = input.lines
        .map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${line}</p>`)
        .join('')
    return `<table width="100%" cellpadding="0" cellspacing="0" style="background:#f6f4ef;font-family:Helvetica,Arial,sans-serif;color:#2b2b2b"><tr><td align="center" style="padding:24px 12px"><table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px"><tr><td style="padding:28px 32px 8px"><h1 style="margin:0 0 16px;font-size:22px;color:${input.accent}">${input.title}</h1>${rows}</td></tr><tr><td style="padding:8px 32px 28px;font-size:12px;color:#8a8a8a">${input.footer}</td></tr></table></td></tr></table>`
}

export const CONVERSATIONS: Conversation[] = [
    {
        subject: 'Welcome to the FMail demo',
        unread: true,
        starred: true,
        demoOnly: true,
        messages: [
            {
                from: { name: 'FMail', address: 'hello@flaremail.app' },
                to: [ALEX],
                hoursAgo: 0.1,
                text: `Hi Alex,

This is a demo of FMail, the mail app that runs on your own Cloudflare account. The mail here is made up, and nothing you do leaves this tab. Archive, star, add labels, search, or write a reply.

A few things to try:
- Press ? to see the keyboard shortcuts.
- Open "Photos from Lisbon" for pictures and files.
- Search for "invoice".

When you want your own, setup takes about five minutes: ${SETUP_URL}

FMail`,
            },
        ],
    },
    {
        subject: 'Question about the starter plan',
        unread: true,
        messages: [
            {
                from: KENJI,
                to: [STUDIO],
                hoursAgo: 2,
                text: `Hello,

I run a small pottery studio and I'm interested in your website starter plan. Does it include help with moving my existing domain? I'd like to keep my current email address too.

Thanks,
Kenji Mori
Mori Pottery`,
            },
        ],
    },
    {
        subject: 'Photos from Lisbon',
        unread: true,
        labels: ['Family'],
        messages: [
            {
                from: MAYA,
                to: [ALEX],
                hoursAgo: 3,
                text: `Finally sorted through the photos! These are my two favourites. The tram one took about twenty tries, so please admire it.

Let's plan the next trip soon.

Maya`,
                files: ['lisbon-sunset.jpg', 'tram-28.jpg'],
            },
        ],
    },
    {
        subject: 'Launch checklist for Friday',
        unread: true,
        labels: ['Work'],
        messages: [
            {
                from: PRIYA,
                to: [ALEX, TOM],
                hoursAgo: 26,
                text: `Hi both,

Here's where we are for Friday's launch:

1. Release notes: done
2. Pricing page: needs a last read
3. Screenshots for the docs: Alex
4. Announcement post: me

Can you each confirm your parts by Thursday noon?

Priya`,
            },
            {
                from: TOM,
                to: [PRIYA, ALEX],
                hoursAgo: 22,
                text: `The docs are ready. I'm only waiting for the final screenshots. Alex, can you send them over when you have a minute?

Tom`,
            },
            {
                from: ALEX,
                to: [PRIYA, TOM],
                hoursAgo: 20,
                text: `The screenshots are in the shared folder. I also fixed the typo on the pricing page.

Alex`,
            },
            {
                from: PRIYA,
                to: [ALEX, TOM],
                hoursAgo: 0.7,
                text: `Perfect, thank you both. I'll send the announcement at 9:00 on Friday.

Priya`,
            },
        ],
    },
    {
        subject: 'Invitation: Design review, Thursday 10:00',
        labels: ['Work'],
        messages: [
            {
                from: PRIYA,
                to: [ALEX, TOM],
                hoursAgo: 5,
                text: `Design review
Thursday, 10:00 to 11:00
Room 3, or the usual video link

We'll go through the new onboarding screens. Please bring your notes.`,
                files: ['invite.ics'],
            },
        ],
    },
    {
        subject: 'Lunch on Thursday?',
        messages: [
            {
                from: JONAS,
                to: [ALEX],
                hoursAgo: 6,
                text: `A new ramen place opened near the station. Thursday at 12:30?

Jonas`,
            },
            {
                from: ALEX,
                to: [JONAS],
                hoursAgo: 5.5,
                text: 'Count me in!',
            },
            {
                from: JONAS,
                to: [ALEX],
                hoursAgo: 4,
                text: 'Booked a table for two. See you there.',
            },
        ],
    },
    {
        subject: 'Your order has shipped',
        unsubscribe: '<https://parcelpost.example/unsubscribe>',
        messages: [
            {
                from: { name: 'Parcel Post', address: 'tracking@parcelpost.example' },
                to: [ALEX],
                hoursAgo: 8,
                text: `Good news: your order is on its way.

Order 58213: Desk lamp, walnut
Arrives on Thursday between 9:00 and 13:00.

Parcel Post`,
                html: card({
                    title: 'Your order is on its way',
                    lines: [
                        '<b>Order 58213</b>: Desk lamp, walnut',
                        'It arrives on <b>Thursday</b>, between 9:00 and 13:00.',
                        'You don’t need to be home: the driver can leave it with a neighbour.',
                    ],
                    footer: 'Parcel Post · You get this mail because you placed an order.',
                    accent: '#2f6f4f',
                }),
            },
        ],
    },
    {
        subject: 'Invoice INV-2041 for the illustrations',
        unread: true,
        labels: ['Work', 'Receipts'],
        messages: [
            {
                from: LENA,
                to: [STUDIO],
                hoursAgo: 23,
                text: `Hi Alex,

Thanks again for the project. The invoice for the six spot illustrations is attached. The payment is due within 30 days.

All the best,
Lena`,
                files: ['invoice-2041.pdf'],
            },
        ],
    },
    {
        subject: 'Your talk was accepted!',
        starred: true,
        messages: [
            {
                from: { name: 'Open Web Summit', address: 'talks@openwebsummit.example' },
                to: [ALEX],
                hoursAgo: 25,
                text: `Dear Alex,

Congratulations! Your talk "Mail on your own terms" was accepted for the Open Web Summit. You speak on the second day, at 14:30, in the main hall.

Please confirm by the end of next week, and send us a short bio and a photo.

The program team`,
            },
        ],
    },
    {
        subject: 'Sunday route: the river loop, 10 km',
        unsubscribe: '<mailto:leave@riversiderunners.example>',
        messages: [
            {
                from: { name: 'Riverside Runners', address: 'crew@riversiderunners.example' },
                to: [ALEX],
                hoursAgo: 28,
                text: `Morning, runners!

This Sunday we run the river loop: 10 km, flat, with a coffee stop at the old mill. We meet at 8:30 by the boathouse.

New to the group? Everyone is welcome, and nobody runs alone.

The crew`,
            },
        ],
    },
    {
        subject: 'Your receipt from Corner Bakery',
        labels: ['Receipts'],
        messages: [
            {
                from: { name: 'Corner Bakery', address: 'receipts@cornerbakery.example' },
                to: [ALEX],
                hoursAgo: 30,
                text: `Thanks for stopping by!

Sourdough loaf: $6.50
Two cardamom buns: $7.00
Flat white: $4.25
Total: $17.75`,
                html: card({
                    title: 'Thanks for stopping by!',
                    lines: [
                        'Sourdough loaf — $6.50',
                        'Two cardamom buns — $7.00',
                        'Flat white — $4.25',
                        '<b>Total — $17.75</b>',
                    ],
                    footer: 'Corner Bakery · 14 Mill Lane',
                    accent: '#b4520a',
                }),
            },
        ],
    },
    {
        subject: 'This week: five small tools worth a look',
        unsubscribe: '<https://weeklybytes.example/leave>',
        messages: [
            {
                from: { name: 'Weekly Bytes', address: 'newsletter@weeklybytes.example' },
                to: [ALEX],
                hoursAgo: 50,
                text: `Five small tools worth a look

1. A colour picker that lives in your menu bar
2. A command line timer for focused work
3. A tiny library for readable dates
4. A notes app that saves plain text files
5. A checker for broken links on your site

See you next week!`,
                html: card({
                    title: 'Five small tools worth a look',
                    lines: [
                        '1. A colour picker that lives in your menu bar',
                        '2. A command line timer for focused work',
                        '3. A tiny library for readable dates',
                        '4. A notes app that saves plain text files',
                        '5. A checker for broken links on your site',
                        'See you next week!',
                    ],
                    footer: 'Weekly Bytes · You subscribed on our website.',
                    accent: '#4651d6',
                }),
            },
        ],
    },
    {
        subject: 'Apartment viewing on Saturday',
        messages: [
            {
                from: ALEX,
                to: [DANIEL],
                hoursAgo: 75,
                text: `Hi Daniel,

I saw the listing for the flat on Harbour Street. Would Saturday morning work for a viewing?

Thanks,
Alex`,
            },
            {
                from: DANIEL,
                to: [ALEX],
                hoursAgo: 52,
                text: `Hi Alex,

Saturday at 10:30 works. The entrance is around the corner, next to the blue door.

Daniel`,
            },
            {
                from: ALEX,
                to: [DANIEL],
                hoursAgo: 51,
                text: 'Great, see you then!',
            },
        ],
    },
    {
        subject: 'Thanks for the recommendation!',
        messages: [
            {
                from: GRACE,
                to: [ALEX],
                hoursAgo: 70,
                text: `The bakery you recommended was wonderful. We went back the next morning for more of those cardamom buns.

I owe you a coffee.

Grace`,
            },
        ],
    },
    {
        subject: 'Next month’s book: A Map of Quiet Places',
        unsubscribe: '<mailto:leave@lanternbooks.example>',
        messages: [
            {
                from: { name: 'Lantern Book Club', address: 'club@lanternbooks.example' },
                to: [ALEX],
                hoursAgo: 80,
                text: `Hello readers,

Next month we read "A Map of Quiet Places". We meet on the last Tuesday at 19:00, upstairs at the shop. Tea is on us.

Happy reading,
The Lantern team`,
            },
        ],
    },
    {
        subject: 'Your bill for November',
        place: 'archive',
        labels: ['Receipts'],
        messages: [
            {
                from: { name: 'Bright Energy', address: 'billing@brightenergy.example' },
                to: [ALEX],
                hoursAgo: 100,
                text: `Your bill for November is ready.

Amount: $64.20
It is paid by direct debit on the 5th.

Bright Energy`,
            },
        ],
    },
    {
        subject: 'Flight confirmation: Lisbon to Berlin',
        place: 'archive',
        labels: ['Travel'],
        messages: [
            {
                from: { name: 'Skyway Air', address: 'bookings@skywayair.example' },
                to: [ALEX],
                hoursAgo: 150,
                text: `Your booking is confirmed.

Booking code: K7Q2LM
Lisbon (LIS) to Berlin (BER)
Departure 18:05, arrival 22:40
Seat 14A

Have a good flight!`,
            },
        ],
    },
    {
        subject: 'Notes from the kickoff',
        place: 'archive',
        labels: ['Work'],
        messages: [
            {
                from: ALEX,
                to: [PRIYA, TOM],
                hoursAgo: 220,
                text: `Hi both,

My notes from today:
- We launch on the 15th.
- Priya owns the announcement, Tom the docs, and I do the screenshots.
- We meet every Monday at 9:30 until the launch.

Alex`,
            },
        ],
    },
    {
        subject: 'Rivera Studio in the city guide',
        unread: true,
        messages: [
            {
                from: { name: 'City Business Guide', address: 'listings@cityguide.example' },
                to: [{ name: '', address: 'info@rivera.example' }],
                hoursAgo: 20,
                text: `Hello,

We would like to add Rivera Studio to this year's guide of local businesses. A basic listing is free. Reply to this message to check your details.

The City Business Guide team`,
            },
        ],
    },
    {
        subject: 'Last chance: 40% off everything',
        place: 'trash',
        unsubscribe: '<https://shoeoutlet.example/unsubscribe>',
        messages: [
            {
                from: { name: 'Shoe Outlet', address: 'deals@shoeoutlet.example' },
                to: [ALEX],
                hoursAgo: 40,
                text: 'Our biggest sale of the year ends tonight. Everything is 40% off.',
            },
        ],
    },
]

export const DRAFT = {
    to: [{ name: 'Elena Park', address: 'elena@parkdesign.example' }],
    subject: 'Proposal for the spring workshop',
    text: `Hi Elena,

Here's a first idea for the spring workshop: two mornings on simple websites for small studios, with time to

`,
}

export const SIGNATURES: Record<string, string> = {
    [ALEX.address]: 'Alex',
    [STUDIO.address]: 'Alex Rivera\nRivera Studio',
}

export const MEMBER = { name: 'Sam Lee', addresses: [STUDIO.address] }

export const PHONE = { name: 'Pixel 9', platform: 'android' as const }
