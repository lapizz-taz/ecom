// Zod schema for word packs. Built-in packs and custom packs (phase 7) share it.

import { z } from 'zod';
import type { Pack, Word } from '@lukochuri/engine';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const line = z.string().trim().min(1).max(60);

/** A text in one or more of the game's languages (at least one). */
export const TextSchema = z
  .object({ en: line.optional(), bn: line.optional(), hi: line.optional() })
  .strict()
  .refine((t) => !!(t.en || t.bn || t.hi), 'needs at least one language');

export const LangSchema = z.enum(['en', 'bn', 'hi']);

export const WordSchema = z
  .object({
    id: z.string().regex(ID, 'word id must be kebab-case').max(60),
    en: z.string().trim().min(1).max(40),
    bn: z.string().trim().min(1).max(40).optional(),
    hi: z.string().trim().min(1).max(40).optional(),
    close: TextSchema.optional(),
    hints: z.array(TextSchema).min(1, 'at least one hint').max(3),
    aliases: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
  })
  .strict();

export const PackSchema = z
  .object({
    id: z.string().regex(ID, 'pack id must be kebab-case').max(40),
    lang: LangSchema,
    name: TextSchema,
    emoji: z.string().min(1).max(16),
    premium: z.boolean(),
    adult: z.boolean().optional(),
    words: z.array(WordSchema).min(1),
  })
  .strict();

export type PackInput = z.infer<typeof PackSchema>;

// Compile-time check that the schema and the engine's types agree.
const _packFits: (p: PackInput) => Pack = (p) => p;
const _wordFits: (w: z.infer<typeof WordSchema>) => Word = (w) => w;
void _packFits;
void _wordFits;
