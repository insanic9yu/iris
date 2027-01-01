// Module Discord (main process): voice through the local Discord client (discord.js), IPC commands discord_* (formerly ipc-media.js).
// Registered in providers.js. If Discord is not running or something is not set up, { error, fatal } comes back (handle),
// never a crash. State changes go to the window as the event 'discord-voice-state'.
// The phone server (companion.js via ipc-remote.js) gets the object via providers.activate(...).get('discord').
module.exports = {
  id: 'discord',
  api: 1,
  kinds: [],
  activate(ctx) {
    const { ipcMain, handle } = ctx;
    const discord = require('./discord').create({
      dir: ctx.dataDir,
      safeStorage: ctx.safeStorage,
      emit: (ch, data) => {
        ctx.send(ch, data);
        if (ctx.overlayPost) ctx.overlayPost(ch, data); // the guide menu over the game
      },
      log: ctx.log
    });
    ipcMain.handle('discord_state', () => discord.state());
    handle('discord_setup', a => discord.configure(a)); // { clientId, clientSecret }
    handle('discord_connect', () => discord.connect());
    handle('discord_disconnect', () => discord.disconnect());
    handle('discord_forget', () => discord.forget());
    handle('discord_guilds', async () => ({ guilds: await discord.guilds() }));
    handle('discord_overview', async () => ({ guilds: await discord.overview() }));
    handle('discord_where', a => discord.where(!!a.force)); // { ready, people, links }
    handle('discord_link', a => ({ links: discord.link(a.steamId, a.discordId) }));
    handle('discord_unlink', a => ({ links: discord.unlink(a.steamId) }));
    handle('discord_channels', async a => ({ channels: await discord.channels(a.guildId) }));
    handle('discord_join', a => discord.joinVoiceChannel(a.channelId));
    handle('discord_leave', () => discord.leaveVoiceChannel());
    handle('discord_mute', () => discord.toggleMute());
    handle('discord_deafen', () => discord.toggleDeafen());
    handle('discord_user_volume', a => discord.setUserVolume(a.userId, a.volume));
    handle('discord_user_mute', a => discord.muteUser(a.userId, a.mute));
    return {
      start: () => discord.start(), // connect quietly, only if confirmed once already
      stop: () => discord.shutdown(),
      exports: discord // for the phone server
    };
  }
};
