// Iris – IPC commands of the file manager (src/files-view.js, files.js); show folders in the file manager instead of Windows Explorer (from main.js)
const path = require('path');
const fs = require('fs');

function register({ handle, log, send, app, shell, userDir }) {
  const files = require('./files').create({
    log,
    places: () => [
      ['Downloads', app.getPath('downloads')],
      ['Documents', app.getPath('documents')],
      ['Desktop', app.getPath('desktop')],
      ['Games', (process.env.SystemDrive || 'C:') + '\\Games'],
      ['Pictures', app.getPath('pictures')],
      ['Videos', app.getPath('videos')]
    ],
    protect: () => {
      const sys = process.env.SystemRoot || 'C:\\Windows',
        drive = (process.env.SystemDrive || 'C:') + '\\';
      return {
        trees: [sys, userDir(), app.isPackaged ? path.dirname(app.getPath('exe')) : path.join(__dirname, '..')],
        roots: [
          process.env.ProgramFiles,
          process.env['ProgramFiles(x86)'],
          process.env.ProgramData,
          drive + 'Users',
          app.getPath('home'),
          app.getPath('appData'),
          process.env.LOCALAPPDATA,
          app.getPath('documents'),
          app.getPath('downloads'),
          app.getPath('desktop'),
          drive + 'Games'
        ]
      };
    },
    trash: p => shell.trashItem(p),
    emit: st => send('files-progress', st)
  });
  // Instead of Windows Explorer: open the Iris file manager on this folder (select: highlight a file in it)
  function showInIris(dir, select) {
    send('files-open', { dir, select: select || '' });
  }
  const showFile = f => showInIris(path.dirname(f), f);
  handle('fs_list', a => files.list(a && a.dir));
  handle('files_paste', a => files.paste(a.mode, a.sources, a.dest));
  handle('files_cancel', () => files.cancel());
  handle('files_delete', a => files.remove(a.paths));
  handle('files_rename', a => files.rename(a.path, a.name));
  handle('files_mkdir', a => files.mkdir(a.dir, a.name));
  handle('files_size', a => files.size(a.path));
  handle('files_open', async a => {
    // Open a file with the default Windows program
    const f = path.resolve(String(a.path || ''));
    if (!fs.existsSync(f)) throw new Error('It is not there any more');
    const err = await shell.openPath(f);
    if (err) throw new Error(err);
    return {};
  });
  // Settings → System: show the data folder, downloads, log in the Iris file manager; open Windows settings
  handle('open_path', async a => {
    if (a.what === 'data') {
      showInIris(userDir());
    } else if (a.what === 'downloads') {
      const d = path.join(app.getPath('downloads'), 'Iris');
      fs.mkdirSync(d, { recursive: true });
      showInIris(d);
    } else if (a.what === 'log') {
      const f = path.join(userDir(), 'launch.log');
      if (!fs.existsSync(f)) throw new Error('There is no log yet');
      showFile(f);
    } else if (a.what === 'winsettings') {
      if (process.platform !== 'win32') throw new Error('Only available on Windows');
      await shell.openExternal('ms-settings:');
    } else throw new Error('Unknown location');
    return {};
  });
  return { showInIris, showFile };
}

module.exports = { register };
