// Install recipes of the Altstore: what is special about a source (FitGirl …) is in installers/<id>.js; repack.js
// does the rest (queue, unpacking, setup with admin rights, firewall, library, uninstall).
// A recipe: { id, source, match (RegExp on the folder name of the setup), type: 'inno', setupNames: [], nameTags: [RegExp],
// nameFromFolder, finish }. Add new recipes to RECIPES here; check() validates them (test/repack.test.js).
const RECIPES = [require('./fitgirl')];

// All other repacks with Inno Setup: behavior as before the recipes (source "Altstore", name from the Altstore title)
const DEFAULT = {
  id: 'inno',
  source: 'Altstore',
  match: null,
  type: 'inno',
  setupNames: ['setup.exe'],
  nameTags: [],
  nameFromFolder: false,
  finish: true // as before for every setup (only applies when QuickSFV runs)
};

function check(r) {
  const bad = m => {
    throw new Error('installer ' + (r && r.id) + ': ' + m);
  };
  if (!r || typeof r.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(r.id)) bad('invalid id');
  if (typeof r.source !== 'string' || !r.source || r.source.length > 40) bad('source');
  if (!(r.match instanceof RegExp)) bad('match');
  if (r.type !== 'inno') bad('only type inno is built');
  if (!Array.isArray(r.setupNames) || r.setupNames.some(n => typeof n !== 'string' || !/^\w[\w.-]{0,59}\.exe$/i.test(n))) bad('setupNames'); // only a file name
  if (!Array.isArray(r.nameTags) || r.nameTags.some(t => !(t instanceof RegExp) || !t.global)) bad('nameTags (RegExp with g)');
  if (typeof r.nameFromFolder !== 'boolean' || typeof r.finish !== 'boolean') bad('nameFromFolder, finish');
  return r;
}
RECIPES.forEach(check);

// Recipe for the folder the setup is in
const recipeFor = folder => RECIPES.find(r => r.match.test(folder || '')) || DEFAULT;
// Names of the setup files in order of precedence: those of the recipes, then setup.exe
const SETUP_NAMES = [
  ...new Set(
    RECIPES.flatMap(r => r.setupNames)
      .concat(DEFAULT.setupNames)
      .map(n => n.toLowerCase())
  )
];
// Markers of all sources that are removed from names (the name often comes before the recipe is known)
const NAME_TAGS = RECIPES.flatMap(r => r.nameTags);

module.exports = { RECIPES, DEFAULT, check, recipeFor, SETUP_NAMES, NAME_TAGS };
