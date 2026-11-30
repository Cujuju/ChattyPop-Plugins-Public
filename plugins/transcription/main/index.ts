// Main downloads missing media and opens the native FFmpeg file chooser.
import { defineMainPlugin, IS_WINDOWS } from '@plugin-sdk/main';
import { FETCH_AUDIO, plugin } from '../shared';

export default defineMainPlugin(plugin, (ctx) => {
  ctx.channels.serve({
    chooseFfmpeg: async () => {
      const [path] = await ctx.dialogs.pickFiles('Choose the FFmpeg executable', IS_WINDOWS ? [{ name: 'Executable', extensions: ['exe'] }] : []);
      if (path) await ctx.channels.core.setFfmpegPath(path);
    },
    clearFfmpegPath: () => ctx.channels.core.setFfmpegPath(null),
  });
  ctx.channels.on(FETCH_AUDIO, async (r) => {
    const error = r.kind === 'attachment' ? await ctx.attachments.fetchTo(r) : await ctx.media.fetchVideoTo(r.url, r.path);
    await ctx.channels.core.audioFetched(r.requestId, error);
  });
});
