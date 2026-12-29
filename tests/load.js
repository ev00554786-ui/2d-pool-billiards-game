// Loads the DOM-free game scripts into Node, in the same order as index.html.
for (const file of ['core/tables', 'core/physics', 'rules/pool', 'rules/snooker']) require(`../js/${file}.js`);
module.exports = globalThis.CueSports;
