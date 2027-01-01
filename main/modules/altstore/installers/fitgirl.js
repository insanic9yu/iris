// Install recipe for FitGirl repacks (formerly hard-coded in repack.js). A recipe holds only data, no code: it runs in the
// main process, and repack.js uses it to start a setup with admin rights. Structure and checks: installers/index.js.
module.exports = {
  id: 'fitgirl',
  source: 'FitGirl', // source in the library (store filter)
  match: /fitgirl/i, // recognizes the repack folder ("… [FitGirl Repack]") the setup is in
  type: 'inno', // Inno Setup: silent command line, exit codes and log as in repack.js
  setupNames: ['setup-fixed.exe', 'setup-fixed-ost.exe'], // fixed setups go before setup.exe (as in Fit-Launcher)
  nameTags: [/\s*[[(]\s*fitgirl[^\])]*[\])]\s*/gi], // remove from names ("[FitGirl Repack]")
  nameFromFolder: true, // game name from the folder instead of the Altstore title (which has versions and DLC lists)
  // After installing, FitGirl starts QuickSFV (file check, waits for a click), then her website and host.cmd.
  // finish: as soon as QuickSFV runs and the Inno log reports success, the helper ends the setup. The program name is fixed
  // in the helper with admin rights (helper/ps/setup.ps1), so it accepts no free names from outside.
  finish: true
};
