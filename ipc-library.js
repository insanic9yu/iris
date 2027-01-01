// Iris – IPC commands of the library: search, add, edit, remove games (from main.js)
const path = require('path');
const fs = require('fs');

function register({ ipcMain, handle, library, programs, artwork, shell, app, dialog, artDir, getWin }) {
  // Iris used to add games of the RecompLauncher app (start via "RecompLauncher.exe --play"); that handoff does not
  // exist any more (Iris now installs recomps itself, recomps.js). Such entries are dropped on scan.
  ipcMain.handle('scan_games', async () => {
    try {
      library.removeCustomWhere(c => /recomplauncher\.exe$/i.test(String(c.exe || '')));
    } catch (e) {}
    return library.list();
  });

  // Search installed programs that are not in the library yet
  handle('scan_programs', async () => ({
    items: await programs.scan(await library.everything(), { shell, app })
  }));

  handle('add_games', a => {
    const ok = (Array.isArray(a.items) ? a.items : []).filter(
      i => i && typeof i.exe === 'string' && i.exe && (!path.isAbsolute(i.exe) || fs.existsSync(i.exe))
    );
    return { added: library.addCustom(ok) };
  });

  // Pick an .exe/.lnk (on Linux any file) by hand
  handle('pick_exe', async () => {
    const r = await dialog.showOpenDialog(getWin(), {
      title: 'Choose a game or program',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [
              { name: 'Programs', extensions: ['exe', 'lnk'] },
              { name: 'All files', extensions: ['*'] }
            ]
          : []
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    let exe = r.filePaths[0],
      args = [];
    if (/\.lnk$/i.test(exe)) {
      const sc = shell.readShortcutLink(exe);
      if (!sc.target) throw new Error('Shortcut has no target');
      args = programs.splitArgs(sc.args || '');
      exe = sc.target;
    }
    return { item: { name: path.basename(exe, path.extname(exe)), exe, args, dir: path.dirname(exe) } };
  });

  handle('edit_game', a => library.edit(String(a.id), { name: a.name, fit: a.fit }));

  handle('remove_game', a => {
    const how = library.remove(String(a.id));
    if (how === 'removed') artwork.purge(artDir(), a.id);
    return { how };
  });

  handle('restore_hidden', () => ({ restored: library.restoreHidden() }));
  ipcMain.handle('hidden_count', () => library.hiddenCount());
}

module.exports = { register };
