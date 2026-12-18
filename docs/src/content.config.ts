import { defineCollection } from 'astro:content'
import { glob } from 'astro/loaders'
import { z } from 'astro/zod'

const docs = defineCollection({
    loader: glob({ pattern: '*.mdx', base: './src/content/docs' }),
    schema: z.object({
        title: z.string(),
        summary: z.string(),
        group: z.enum(['Get started', 'Mail', 'Your mailbox', 'Running it']),
        order: z.number(),
    }),
})

export const collections = { docs }
