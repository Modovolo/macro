import { z } from 'zod';

const snowflake = z.string().regex(/^[1-9]\d{0,19}$/);
const source = z.object({ id: snowflake, name: z.string().min(1) });
const archiveSchema = z.object({
  guild: source,
  channel: source,
  messages: z.array(z.unknown()),
});
const messageSchema = z.object({
  id: snowflake,
  timestamp: z.string().datetime({ offset: true }),
  author: source.extend({ nickname: z.string().nullish() }),
  content: z.string(),
  reference: z
    .object({
      messageId: snowflake.nullish(),
      channelId: snowflake.nullish(),
      guildId: snowflake.nullish(),
    })
    .nullish(),
});

export interface DiscordMonth {
  title: string;
  month: string;
  markdown: string;
  count: number;
  exceedsSaveLimit: boolean;
}

/** Parse one server channel locally; attachments and empty/system-only entries aren't imported. */
export function parseDiscordArchive(raw: string) {
  const { guild, channel, messages } = archiveSchema.parse(JSON.parse(raw));
  const groups = new Map<string, { time: string; text: string }[]>();
  const seen = new Set<string>();
  let skipped = 0;
  for (const entry of messages) {
    const parsed = messageSchema.safeParse(entry);
    if (
      !parsed.success ||
      !parsed.data.content.trim() ||
      seen.has(parsed.data.id)
    ) {
      skipped++;
      continue;
    }
    const { id, timestamp, content, author, reference } = parsed.data;
    seen.add(id);
    const time = new Date(timestamp).toISOString();
    const month = time.slice(0, 7);
    const url = `https://discord.com/channels/${guild.id}`;
    const lines = [
      `${time} · ${author.nickname || author.name} (${author.id})`,
      content,
    ];
    // Keep untrusted Markdown, embeds and mention syntax literal in the saved document.
    const body = lines.join('\n');
    let length = 3;
    for (const match of body.matchAll(/`+/g))
      length = Math.max(length, match[0].length + 1);
    const fence = '`'.repeat(length);
    const quote = [fence, body, fence].join('\n');
    const links = [`[Message](${url}/${channel.id}/${id})`];
    if (reference?.messageId) {
      links.push(
        `[Reply to](https://discord.com/channels/${reference.guildId ?? guild.id}/${reference.channelId ?? channel.id}/${reference.messageId})`
      );
    }
    const rows = groups.get(month) ?? [];
    rows.push({ time, text: links.join(' · ') + '\n\n' + quote });
    groups.set(month, rows);
  }
  const months: DiscordMonth[] = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, rows]) => {
      rows.sort((a, b) => a.time.localeCompare(b.time));
      const channelTitle = [...`${guild.name} · #${channel.name}`]
        .slice(0, 170)
        .join('');
      const title = `Discord · ${channelTitle} · ${month}`;
      const markdown = rows.map((row) => row.text).join('\n\n');
      // The Markdown creation endpoint uses Axum's default 2 MiB JSON body limit.
      const request = JSON.stringify({ documentName: title, markdown });
      return {
        month,
        title,
        markdown,
        exceedsSaveLimit:
          new TextEncoder().encode(request).length > 2 * 1024 * 1024,
        count: rows.length,
      };
    });
  return { months, skipped };
}
