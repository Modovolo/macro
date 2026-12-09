// @vitest-environment node
import { expect, it } from 'vitest';
import { parseDiscordArchive } from './discord-archive';

it('keeps message bodies literal, groups offsets by UTC and preserves cross-channel citations', () => {
  const message = {
    id: '3',
    author: { id: '4', name: 'Author' },
    timestamp: '2026-02-01T01:00:00+02:00',
    content: 'Code:\n```\nexample\n```',
    reference: { guildId: '5', channelId: '6', messageId: '7' },
  };
  const archive = parseDiscordArchive(
    JSON.stringify({
      guild: { id: '1', name: 'Guild' },
      channel: { id: '2', name: 'Channel' },
      messages: [message, message, null, { ...message, id: '8', content: '' }],
    })
  );
  expect(archive.skipped).toBe(3);
  expect(archive.months).toHaveLength(1);
  const [month] = archive.months;
  expect(month.month).toBe('2026-01');
  expect(month.markdown).toContain(
    '[Reply to](https://discord.com/channels/5/6/7)'
  );
  expect(month.markdown).toContain('\n````\n2026-01-31');
  expect(month.markdown).toContain(message.content + '\n````');
});
