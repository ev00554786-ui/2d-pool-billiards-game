// Loads the DOM-free game scripts into Node.
require('../js/config.js');
require('../js/physics.js');
require('../js/rules.js');
require('../js/ai.js');
module.exports = globalThis.Pool;
